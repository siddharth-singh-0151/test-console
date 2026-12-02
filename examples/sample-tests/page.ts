// A tiny app under test, rendered with setContent so the tests need no server or network.
// VARIANT=changed moves the banner so the screenshot comparison has something to catch.
export function appHtml(variant = process.env.VARIANT ?? "base") {
  const banner = variant === "changed" ? "margin-top:60px;background:#c62828" : "margin-top:20px;background:#2f5bea";
  return `<!doctype html><html><body style="margin:0;font:16px sans-serif;background:#fff">
  <div id="banner" style="${banner};color:#fff;padding:16px">Adapter console
    <span id="clock" style="float:right">${new Date().toISOString()}</span></div>
  <form id="login" style="padding:16px">
    <input id="user" placeholder="user"> <input id="pass" type="password" placeholder="password">
    <button id="go" type="button">Sign in</button> <p id="msg"></p>
  </form>
  <footer style="padding:16px"><a href="#help">Help</a> <a href="#privacy">Privacy</a></footer>
  <script>
    document.getElementById("go").onclick = () => {
      const ok = document.getElementById("pass").value === "secret";
      document.getElementById("msg").textContent = ok ? "Welcome" : "Wrong password";
      if (ok) localStorage.setItem("user", document.getElementById("user").value);
    };
  </script></body></html>`;
}
