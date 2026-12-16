// Adds the login screen, saved scores and a live AI chat to the CGA page.
(() => {
  const api = async (url, method = "GET", data) => {
    const r = await fetch(url, {
      method,
      headers: data ? { "Content-Type": "application/json" } : {},
      body: data && JSON.stringify(data),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j;
  };
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  const view = document.getElementById("view"),
    nav = document.getElementById("nav");
  const baseDraw = draw,
    baseSave = save;
  const empty = () => ({
    mail: [],
    chat: [],
    call: [],
    times: [],
    history: [],
  });
  let user = null;

  function loginScreen() {
    nav.hidden = true;
    const name = el("input", {
      placeholder: "Username",
      autocomplete: "username",
    });
    const pw = el("input", {
      placeholder: "Password (8+ characters)",
      type: "password",
      autocomplete: "current-password",
    });
    const msg = el("p", { className: "bad" });
    [name, pw].forEach(
      (i) => (i.style.cssText = "font:inherit;padding:10px;width:100%")
    );
    const submit = (path) => async () => {
      try {
        await api(path, "POST", {
          name: name.value.trim(),
          password: pw.value,
        });
        await start();
      } catch (e) {
        msg.textContent = e.message;
      }
    };
    view.replaceChildren(
      el(
        "div",
        { className: "stack" },
        el("h2", { textContent: "Log in to train" }),
        name,
        pw,
        el("button", {
          className: "go",
          textContent: "Log in",
          onclick: submit("/api/login"),
        }),
        el("button", {
          textContent: "Create account",
          onclick: submit("/api/register"),
        }),
        msg
      )
    );
  }

  function aiPanel() {
    const pick = el(
      "select",
      {},
      new Option("HR recruiter", "hr"),
      new Option("Bank KYC agent", "bank"),
      new Option("Tech support", "tech")
    );
    const log = el("div"),
      input = el("textarea", {
        placeholder: "Your reply. Use made-up details only.",
      });
    const say = (who, text) =>
      log.append(
        el(
          "div",
          { className: "box" },
          el("b", { textContent: who + ": " }),
          text
        )
      );
    const reply = el("button", { textContent: "Send reply", disabled: true });
    const begin = el("button", {
      className: "go",
      textContent: "Start AI chat",
    });
    const talk = async (message) => {
      begin.disabled = reply.disabled = pick.disabled = true;
      try {
        const a = await api("/api/chat", "POST", {
          persona: pick.value,
          message,
        });
        if (message) {
          say("You", message);
          say(
            a.safe ? "Coach (safe)" : "Coach (risky)",
            `${a.tip} Tactic: ${a.tactic}`
          );
        }
        say("Scammer (simulated)", a.reply);
        input.value = "";
      } catch (e) {
        say("Error", e.message);
      }
      begin.disabled = pick.disabled = false;
      reply.disabled = !log.children.length;
    };
    begin.onclick = () => {
      log.replaceChildren();
      talk("");
    };
    reply.onclick = () => input.value.trim() && talk(input.value.trim());
    return el(
      "section",
      {},
      el("h2", { textContent: "Live AI scammer" }),
      el("p", {
        className: "mute",
        textContent:
          "Your replies are sent to Google Gemini. Never type real passwords, codes or personal details.",
      }),
      pick,
      " ",
      begin,
      log,
      input,
      reply
    );
  }

  window.draw = () => {
    if (!user) return loginScreen();
    nav.hidden = false;
    baseDraw();
    if (tab === "Home") {
      const p = view.querySelector("p");
      p.textContent =
        "Three safe simulations. Scores are saved to your account. AI chat replies are sent to Google Gemini.";
      view.append(
        " ",
        el("button", {
          textContent: `Log out ${user}`,
          onclick: async () => {
            await api("/api/logout", "POST", {});
            localStorage.removeItem("cga");
            location.reload();
          },
        })
      );
    }
    if (tab === "Social bot") view.append(aiPanel());
  };
  window.save = () => {
    baseSave();
    if (user) api("/api/scores", "PUT", S).catch(console.warn);
  };

  async function start() {
    const me = await api("/api/me");
    user = me.name;
    S = me.scores || empty();
    baseSave();
    go("Home");
  }
  start().catch(loginScreen);
})();