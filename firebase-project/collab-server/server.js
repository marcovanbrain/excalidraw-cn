const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const port = Number(process.env.PORT || 8080);
const allowedOrigins = String(process.env.CORS_ORIGIN || "*")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
app.get("/", (_request, response) => {
  response.status(200).send("Excalidraw CN collaboration server is ready.");
});
app.get("/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

const server = http.createServer(app);
const io = new Server(server, {
  transports: ["websocket", "polling"],
  allowEIO3: true,
  cors: {
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin;
    callback(
      null,
      !origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin),
    );
  },
});

io.on("connection", (socket) => {
  io.to(socket.id).emit("init-room");

  socket.on("join-room", async (roomId) => {
    await socket.join(roomId);
    const sockets = await io.in(roomId).fetchSockets();
    if (sockets.length <= 1) {
      io.to(socket.id).emit("first-in-room");
    } else {
      socket.broadcast.to(roomId).emit("new-user", socket.id);
    }
    io.in(roomId).emit(
      "room-user-change",
      sockets.map((roomSocket) => roomSocket.id),
    );
  });

  socket.on("server-broadcast", (roomId, encryptedData, iv) => {
    socket.broadcast.to(roomId).emit("client-broadcast", encryptedData, iv);
  });
  socket.on("server-volatile-broadcast", (roomId, encryptedData, iv) => {
    socket.volatile.broadcast
      .to(roomId)
      .emit("client-broadcast", encryptedData, iv);
  });

  socket.on("user-follow", async (payload) => {
    if (!payload?.userToFollow?.socketId) {
      return;
    }
    const roomId = `follow@${payload.userToFollow.socketId}`;
    if (payload.action === "FOLLOW") {
      await socket.join(roomId);
    } else if (payload.action === "UNFOLLOW") {
      await socket.leave(roomId);
    } else {
      return;
    }
    const sockets = await io.in(roomId).fetchSockets();
    io.to(payload.userToFollow.socketId).emit(
      "user-follow-room-change",
      sockets.map((roomSocket) => roomSocket.id),
    );
  });

  socket.on("disconnecting", async () => {
    for (const roomId of Array.from(socket.rooms)) {
      const remaining = (await io.in(roomId).fetchSockets()).filter(
        (roomSocket) => roomSocket.id !== socket.id,
      );
      if (roomId.startsWith("follow@")) {
        if (remaining.length === 0) {
          io.to(roomId.slice("follow@".length)).emit("broadcast-unfollow");
        }
      } else if (remaining.length > 0) {
        socket.broadcast
          .to(roomId)
          .emit("room-user-change", remaining.map((roomSocket) => roomSocket.id));
      }
    }
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Collaboration server listening on port ${port}`);
});
