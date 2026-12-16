import React, { useCallback, useEffect, useRef, useState } from "react";
import type { CollabAPI } from "../collab/Collab";
import { t } from "../../i18n";
import "./CollaborationMedia.scss";

const ICE_CONFIGURATION: RTCConfiguration = {
  // STUN helps peers discover direct routes. Production deployments should add
  // a TURN service for networks that block peer-to-peer connections.
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

export const CollaborationMedia = ({
  collabAPI,
  isCollaborating,
}: {
  collabAPI: CollabAPI | null;
  isCollaborating: boolean;
}) => {
  const [peerIds, setPeerIds] = useState<string[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(
    new Map(),
  );
  const [isMuted, setIsMuted] = useState(false);
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [isMediaActive, setIsMediaActive] = useState(false);
  const [error, setError] = useState("");
  const connections = useRef(new Map<string, RTCPeerConnection>());
  const pendingCandidates = useRef(new Map<string, RTCIceCandidateInit[]>());
  const localStream = useRef<MediaStream | null>(null);

  const removeConnection = useCallback((peerId: string) => {
    const connection = connections.current.get(peerId);
    if (connection) {
      connection.onicecandidate = null;
      connection.ontrack = null;
      connection.close();
      connections.current.delete(peerId);
    }
    pendingCandidates.current.delete(peerId);
    setRemoteStreams((current) => {
      const next = new Map(current);
      next.delete(peerId);
      return next;
    });
  }, []);

  const getConnection = useCallback(
    (peerId: string) => {
      const existing = connections.current.get(peerId);
      if (existing) {
        return existing;
      }
      const connection = new RTCPeerConnection(ICE_CONFIGURATION);
      connection.onicecandidate = (event) => {
        if (event.candidate) {
          collabAPI?.broadcastMediaSignal(peerId, {
            type: "candidate",
            candidate: event.candidate.toJSON(),
          });
        }
      };
      connection.ontrack = (event) => {
        const stream = event.streams[0] || new MediaStream([event.track]);
        setRemoteStreams((current) => new Map(current).set(peerId, stream));
      };
      connection.onconnectionstatechange = () => {
        if (connection.connectionState === "failed") {
          setError(t("media.errorConnection"));
          removeConnection(peerId);
        }
      };
      connections.current.set(peerId, connection);
      return connection;
    },
    [collabAPI, removeConnection],
  );

  const addLocalTracks = useCallback((connection: RTCPeerConnection) => {
    localStream.current?.getTracks().forEach((track) => {
      if (
        !connection.getSenders().some((sender) => sender.track?.id === track.id)
      ) {
        connection.addTrack(track, localStream.current!);
      }
    });
  }, []);

  const sendOffer = useCallback(
    async (peerId: string, connection: RTCPeerConnection) => {
      addLocalTracks(connection);
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      collabAPI?.broadcastMediaSignal(peerId, {
        type: "offer",
        description: connection.localDescription?.toJSON(),
      });
    },
    [addLocalTracks, collabAPI],
  );

  const ensurePeerConnection = useCallback(
    async (peerId: string, localId: string, force = false) => {
      if (
        !localId ||
        localId.localeCompare(peerId) > 0 ||
        (!force &&
          !localStream.current
            ?.getTracks()
            .some((track) => track.readyState === "live"))
      ) {
        return;
      }
      const connection = getConnection(peerId);
      if (connection.signalingState === "stable") {
        await sendOffer(peerId, connection);
      }
    },
    [getConnection, sendOffer],
  );

  useEffect(() => {
    if (!collabAPI || !isCollaborating) {
      setPeerIds([]);
      return;
    }
    const unsubscribePeers = collabAPI.subscribeMediaPeers(setPeerIds);
    return unsubscribePeers;
  }, [collabAPI, isCollaborating]);

  useEffect(() => {
    if (!collabAPI || !isCollaborating) {
      return;
    }
    return collabAPI.subscribeMediaSignals(async (from, signal) => {
      const { localId } = collabAPI.getMediaPeerInfo();
      if (signal.type === "hangup") {
        removeConnection(from);
        return;
      }

      const connection = getConnection(from);
      try {
        if (signal.type === "candidate" && signal.candidate) {
          if (connection.remoteDescription) {
            await connection.addIceCandidate(signal.candidate);
          } else {
            const candidates = pendingCandidates.current.get(from) || [];
            candidates.push(signal.candidate);
            pendingCandidates.current.set(from, candidates);
          }
          return;
        }

        if (signal.type === "renegotiate") {
          if (localId.localeCompare(from) < 0) {
            signal.mediaKinds?.forEach((kind) => {
              const hasKind = connection
                .getTransceivers()
                .some((item) => item.receiver.track.kind === kind);
              if (!hasKind) {
                connection.addTransceiver(kind, { direction: "recvonly" });
              }
            });
            await ensurePeerConnection(from, localId, true);
          }
          return;
        }

        if (signal.type === "offer" && signal.description) {
          await connection.setRemoteDescription(signal.description);
          const candidates = pendingCandidates.current.get(from) || [];
          pendingCandidates.current.delete(from);
          for (const candidate of candidates) {
            await connection.addIceCandidate(candidate);
          }
          addLocalTracks(connection);
          const answer = await connection.createAnswer();
          await connection.setLocalDescription(answer);
          collabAPI.broadcastMediaSignal(from, {
            type: "answer",
            description: connection.localDescription?.toJSON(),
          });
        } else if (signal.type === "answer" && signal.description) {
          await connection.setRemoteDescription(signal.description);
          const candidates = pendingCandidates.current.get(from) || [];
          pendingCandidates.current.delete(from);
          for (const candidate of candidates) {
            await connection.addIceCandidate(candidate);
          }
        }
      } catch (cause) {
        console.error("Collaboration media negotiation failed", cause);
        setError(t("media.errorConnection"));
      }
    });
  }, [
    addLocalTracks,
    collabAPI,
    ensurePeerConnection,
    getConnection,
    isCollaborating,
    removeConnection,
  ]);

  useEffect(() => {
    const { localId } = collabAPI?.getMediaPeerInfo() || { localId: "" };
    if (!localId) {
      return;
    }
    peerIds.forEach((peerId) => {
      void ensurePeerConnection(peerId, localId).catch((cause) => {
        console.error("Could not start collaboration media", cause);
        setError(t("media.errorConnection"));
      });
    });
  }, [collabAPI, ensurePeerConnection, peerIds]);

  useEffect(() => {
    connections.current.forEach((_, peerId) => {
      if (!peerIds.includes(peerId)) {
        removeConnection(peerId);
      }
    });
  }, [peerIds, removeConnection]);

  const addStream = useCallback(
    async (stream: MediaStream) => {
      if (!localStream.current) {
        localStream.current = new MediaStream();
      }
      stream
        .getTracks()
        .forEach((track) => localStream.current?.addTrack(track));
      const { localId, peerIds: connectedPeers } =
        collabAPI?.getMediaPeerInfo() || { localId: "", peerIds: [] };
      connectedPeers.forEach((peerId) => {
        const connection = getConnection(peerId);
        addLocalTracks(connection);
        if (localId.localeCompare(peerId) < 0) {
          void sendOffer(peerId, connection);
        } else {
          collabAPI?.broadcastMediaSignal(peerId, {
            type: "renegotiate",
            mediaKinds: localStream.current
              ?.getTracks()
              .filter((track) => track.readyState === "live")
              .map((track) => track.kind as "audio" | "video"),
          });
        }
      });
      setIsMediaActive(
        !!localStream.current
          .getTracks()
          .some((track) => track.readyState === "live"),
      );
    },
    [addLocalTracks, collabAPI, getConnection, sendOffer],
  );

  const startVoice = async () => {
    setError("");
    if (peerIds.length > 5) {
      setError(t("media.peerLimitWarning"));
      return;
    }
    try {
      await addStream(
        await navigator.mediaDevices.getUserMedia({ audio: true }),
      );
      setIsMuted(false);
    } catch (cause) {
      console.error("Microphone access failed", cause);
      setError(t("media.errorMicrophone"));
    }
  };

  const shareScreen = async () => {
    setError("");
    if (peerIds.length > 5) {
      setError(t("media.peerLimitWarning"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
      });
      const screenTrack = stream.getVideoTracks()[0];
      screenTrack.onended = () => {
        localStream.current?.removeTrack(screenTrack);
        connections.current.forEach((connection, peerId) => {
          const sender = connection
            .getSenders()
            .find((item) => item.track?.id === screenTrack.id);
          if (sender) {
            connection.removeTrack(sender);
            const { localId } = collabAPI?.getMediaPeerInfo() || {
              localId: "",
            };
            if (localId.localeCompare(peerId) < 0) {
              void sendOffer(peerId, connection);
            } else {
              collabAPI?.broadcastMediaSignal(peerId, {
                type: "renegotiate",
                mediaKinds: localStream.current
                  ?.getTracks()
                  .filter((track) => track.readyState === "live")
                  .map((track) => track.kind as "audio" | "video"),
              });
            }
          }
        });
        setIsSharingScreen(false);
        setIsMediaActive(
          !!localStream.current
            ?.getTracks()
            .some((track) => track.readyState === "live"),
        );
      };
      await addStream(stream);
      setIsSharingScreen(true);
    } catch (cause) {
      console.error("Screen sharing failed", cause);
      setError(t("media.errorScreen"));
    }
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    localStream.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  };

  const stopMedia = useCallback(() => {
    localStream.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    localStream.current = null;
    [...connections.current.keys()].forEach((peerId) => {
      collabAPI?.broadcastMediaSignal(peerId, { type: "hangup" });
      removeConnection(peerId);
    });
    setRemoteStreams(new Map());
    setIsMuted(false);
    setIsSharingScreen(false);
    setIsMediaActive(false);
    setError("");
  }, [collabAPI, removeConnection]);

  useEffect(() => {
    if (!isCollaborating) {
      stopMedia();
    }
  }, [isCollaborating, stopMedia]);

  useEffect(
    () => () => {
      localStream.current?.getTracks().forEach((track) => track.stop());
      connections.current.forEach((connection) => connection.close());
      connections.current.clear();
    },
    [],
  );

  if (!isCollaborating || !collabAPI) {
    return null;
  }

  const hasMicrophone = !!localStream.current
    ?.getAudioTracks()
    .some((track) => track.readyState === "live");

  return (
    <aside className="CollaborationMedia" aria-label={t("media.title")}>
      <div className="CollaborationMedia__actions">
        {!hasMicrophone && (
          <button type="button" onClick={() => void startVoice()}>
            {t("media.startVoice")}
          </button>
        )}
        {!isSharingScreen && (
          <button type="button" onClick={() => void shareScreen()}>
            {t("media.shareScreen")}
          </button>
        )}
        {hasMicrophone && (
          <button type="button" onClick={toggleMute}>
            {isMuted ? t("media.unmute") : t("media.mute")}
          </button>
        )}
        {isMediaActive && (
          <button type="button" onClick={stopMedia}>
            {t("media.stop")}
          </button>
        )}
      </div>
      <p className="CollaborationMedia__notice">
        {t("media.connectionNotice")}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="CollaborationMedia__streams">
        {[...remoteStreams].map(([peerId, stream]) => (
          <div className="CollaborationMedia__stream" key={peerId}>
            <audio autoPlay ref={(node) => node && (node.srcObject = stream)} />
            {!!stream.getVideoTracks().length && (
              <video
                autoPlay
                playsInline
                muted
                aria-label={t("media.remoteScreen")}
                ref={(node) => node && (node.srcObject = stream)}
              />
            )}
          </div>
        ))}
      </div>
      {peerIds.length > 5 && <p role="alert">{t("media.peerLimitWarning")}</p>}
    </aside>
  );
};
