// CGA server: login, per-user scores and AI scam bot. Node 18+, no packages.
const http = require("http"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";
const DB = path.join(__dirname, "users.json");
const users = Object.assign(
  Object.create(null),
  fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : {}
);
const sessions = new Map(),
  hits = new Map();
const save = () => fs.writeFileSync(DB, JSON.stringify(users));
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString("hex");

const PERSONAS = {
  hr: "a fake HR recruiter asking for a registration fee",
  bank: "a fake bank KYC agent pushing for an OTP",
  tech: "a fake tech support agent pushing for remote access",
};

function limited(id, max) {
  const now = Date.now(),
    list = (hits.get(id) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(id, list);
  return list.length > max;
}
function send(res, code, data, headers = {}) {
  res.writeHead(code, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 20000) throw new Error("too big");
  }
  return JSON.parse(s || "{}");
}
function session(req) {
  const t = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || "")?.[1];
  const s = sessions.get(t);
  return s && s.expires > Date.now() ? { ...s, token: t, ref: s } : null;
}
function login(res, name) {
  const t = crypto.randomBytes(24).toString("hex");
  sessions.set(t, { name, expires: Date.now() + 8 * 3600e3, chats: {} });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  send(
    res,
    200,
    { name },
    {
      "Set-Cookie": `sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`,
    }
  );
}
async function askAI(persona, history) {
  const system = `This is a security awareness training game. Role-play ${PERSONAS[persona]}. The trainee knows it is simulated.
Use only fictional names, amounts and .example links. Never ask for or repeat real personal data. Keep "reply" under 50 words.
"tactic" names the manipulation used. "tip" coaches the trainee on their last answer. "safe" is true if that answer refused or verified independently.
Return only JSON: {"reply":"","tactic":"","tip":"","safe":false}`;
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: history,
        generationConfig: { responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(30000),
    }
  );
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${await r.text()}`);
  const d = await r.json();
  return JSON.parse(
    d.candidates[0].content.parts.map((p) => p.text || "").join("")
  );
}

http
  .createServer(async (req, res) => {
    try {
      const url = req.url.split("?")[0],
        ip = req.socket.remoteAddress;
      if (req.method === "GET" && url === "/") {
        const html = fs.readFileSync(
          path.join(__dirname, "index.html"),
          "utf8"
        );
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(
          html.replace(
            "</body>",
            '<script src="/cga-addon.js"></script></body>'
          )
        );
      }
      if (req.method === "GET" && url === "/cga-addon.js") {
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
        });
        return res.end(fs.readFileSync(path.join(__dirname, "cga-addon.js")));
      }
      if (
        req.method !== "GET" &&
        !(req.headers["content-type"] || "").startsWith("application/json")
      )
        return send(res, 415, { error: "JSON only" });

      if (
        req.method === "POST" &&
        (url === "/api/register" || url === "/api/login")
      ) {
        if (limited(ip, 10))
          return send(res, 429, { error: "Too many tries. Wait a minute." });
        const { name = "", password = "" } = await body(req);
        if (
          !/^\w{3,20}$/.test(name) ||
          typeof password !== "string" ||
          password.length < 8 ||
          password.length > 100
        )
          return send(res, 400, {
            error:
              "Use a 3–20 character username and a password of 8+ characters.",
          });
        if (url === "/api/register") {
          if (users[name])
            return send(res, 409, { error: "That username is taken." });
          const salt = crypto.randomBytes(16).toString("hex");
          users[name] = { salt, hash: hash(password, salt), scores: null };
          save();
          return login(res, name);
        }
        const u = users[name];
        const ok =
          u &&
          crypto.timingSafeEqual(
            Buffer.from(u.hash),
            Buffer.from(hash(password, u.salt))
          );
        return ok
          ? login(res, name)
          : send(res, 401, { error: "Wrong username or password." });
      }

      const s = session(req);
      if (!s) return send(res, 401, { error: "Please log in." });
      if (url === "/api/me")
        return send(res, 200, { name: s.name, scores: users[s.name].scores });
      if (req.method === "POST" && url === "/api/logout") {
        sessions.delete(s.token);
        return send(res, 200, {});
      }
      if (req.method === "PUT" && url === "/api/scores") {
        users[s.name].scores = await body(req);
        save();
        return send(res, 200, {});
      }
      if (req.method === "POST" && url === "/api/chat") {
        if (!KEY)
          return send(res, 503, {
            error: "AI is off: set GEMINI_API_KEY and restart.",
          });
        if (limited(s.name, 15))
          return send(res, 429, {
            error: "Slow down and try again in a minute.",
          });
        const { persona, message = "" } = await body(req);
        if (!Object.hasOwn(PERSONAS, persona))
          return send(res, 400, { error: "Unknown persona." });
        const prev = message ? s.ref.chats[persona] || [] : [];
        const history = [
          ...prev,
          {
            role: "user",
            parts: [
              { text: String(message).slice(0, 500) || "Start the scenario." },
            ],
          },
        ];
        const out = await askAI(persona, history);
        s.ref.chats[persona] = [
          ...history,
          { role: "model", parts: [{ text: JSON.stringify(out) }] },
        ].slice(-20);
        return send(res, 200, out);
      }
      send(res, 404, { error: "Not found" });
    } catch (e) {
      console.error(e.message);
      if (!res.headersSent)
        send(res, 500, { error: "Something went wrong. Try again." });
    }
  })
  .listen(PORT, () => console.log(`CGA running at http://localhost:${PORT}`));