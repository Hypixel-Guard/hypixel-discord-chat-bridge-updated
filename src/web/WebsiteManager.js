const config = require("../../config.json");
const WebSocket = require("ws");
const http = require("http");

class WebServer {
  constructor(bot) {
    this.bot = bot;
    this.port = config.web.port;
    this.start = Date.now();
  }

  async connect() {
    if (config.web.enabled === false) return;

    const server = http.createServer();
    const wss = new WebSocket.Server({ noServer: true });
    this.server = server;
    this.wss = wss;

    wss.on("connection", (ws) => {
      console.web("Client has connected to the server.");
      ws.on("error", (error) => console.error(error));
      ws.on("message", (message) => this.onMessage(message));
    });

    server.on("upgrade", (request, socket, head) => {
      if (request.url === "/message") {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit("connection", ws, request);
        });
      } else {
        socket.destroy();
      }
    });

    server.on("error", (error) => console.error(error));
    server.listen(this.port, () => {
      console.web(`WebSocket running at http://localhost:${this.port}/`);
    });

    server.on("request", (req, res) => {
      if (req.url === "/uptime") {
        res.end(
          JSON.stringify({
            success: true,
            uptime: Date.now() - this.start
          })
        );
      } else {
        res.end(
          JSON.stringify({
            success: false,
            error: "Invalid route"
          })
        );
      }
    });
  }

  /** Runs what a client sent in Minecraft chat, if it has the token. */
  onMessage(data) {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }

    if (message?.type !== "message" || message.token !== config.web.token || !message.data) {
      return;
    }

    console.web(`Received: ${JSON.stringify({ ...message, token: "hidden" })}`);
    try {
      bot.chat(message.data);
    } catch (error) {
      console.error(error);
    }
  }

  /** Sends a Minecraft chat message to every connected client. */
  broadcast(message) {
    for (const ws of this.wss?.clients ?? []) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
      }
    }
  }

  stop() {
    for (const ws of this.wss?.clients ?? []) ws.terminate();
    this.server?.close();
  }
}

module.exports = WebServer;
