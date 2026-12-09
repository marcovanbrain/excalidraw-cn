import React, { FormEvent, useEffect, useState } from "react";
import { t } from "../../i18n";
import {
  CloudSceneComment,
  createCloudSceneComment,
  subscribeToCloudSceneComments,
} from "../data/cloudScenes";

export const CloudCommentsPanel = ({
  uid,
  authorName,
  sceneId,
  keyValue,
}: {
  uid: string;
  authorName: string;
  sceneId: string;
  keyValue: string;
}) => {
  const [comments, setComments] = useState<CloudSceneComment[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    subscribeToCloudSceneComments(
      uid,
      sceneId,
      keyValue,
      setComments,
      (subscriptionError) => setError(subscriptionError.message),
    )
      .then((stop) => {
        if (cancelled) {
          stop();
        } else {
          unsubscribe = stop;
        }
      })
      .catch((subscriptionError) => {
        setError(
          subscriptionError instanceof Error
            ? subscriptionError.message
            : String(subscriptionError),
        );
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [uid, sceneId, keyValue]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      return;
    }
    setIsSending(true);
    setError("");
    try {
      await createCloudSceneComment(uid, authorName, sceneId, keyValue, text);
      setText("");
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : String(submitError),
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      className="CloudWorkspaceDialog__comments"
      aria-label={t("cloudWorkspace.commentsTitle")}
    >
      <h4>{t("cloudWorkspace.commentsTitle")}</h4>
      <div className="CloudWorkspaceDialog__commentList" aria-live="polite">
        {comments.map((comment) => (
          <article className="CloudWorkspaceDialog__comment" key={comment.id}>
            <div className="CloudWorkspaceDialog__commentByline">
              <strong>{comment.authorName}</strong>
              <time dateTime={new Date(comment.createdAt).toISOString()}>
                {new Date(comment.createdAt).toLocaleString()}
              </time>
            </div>
            <p>{comment.text}</p>
          </article>
        ))}
        {!comments.length && <p>{t("cloudWorkspace.noComments")}</p>}
      </div>
      <form onSubmit={handleSubmit}>
        <textarea
          className="CloudWorkspaceDialog__input"
          value={text}
          maxLength={2000}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("cloudWorkspace.commentPlaceholder")}
          aria-label={t("cloudWorkspace.commentPlaceholder")}
        />
        <button
          className="excalidraw-button"
          type="submit"
          disabled={isSending || !text.trim()}
        >
          {t("cloudWorkspace.sendComment")}
        </button>
      </form>
      {error && (
        <p className="CloudWorkspaceDialog__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};
