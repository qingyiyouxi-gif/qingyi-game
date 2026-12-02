const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "src/app.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "src/styles.css"), "utf8");

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL ${message}`);
    process.exitCode = 1;
  } else {
    console.log(`PASS ${message}`);
  }
}

const start = app.indexOf("async function profileDashboardPage(){");
const end = app.indexOf("async function profileEditPage(){", start);
const fn = start >= 0 && end > start ? app.slice(start, end) : "";

assert(Boolean(fn), "profile dashboard renderer exists");
assert(fn.includes('supabase.rpc("qy_get_my_currency_wallet")'), "wallet uses existing authenticated RPC");
assert(fn.indexOf("const walletPromise=") < fn.indexOf("await loadProfileDashboardCore(uid)"), "wallet and profile core requests start concurrently");
assert(fn.includes('data-profile-points-balance'), "points balance is shown in wallet section");
assert(fn.includes('data-profile-coin-balance'), "coin balance is shown in wallet section");
assert(fn.includes('href="#profile/ledger/points"'), "points wallet links to points ledger");
assert(fn.includes('href="#profile/ledger/qingyi-coins"'), "coin wallet links to coin ledger");
assert(fn.includes('setText("[data-profile-coin-balance]","暂不可用")'), "wallet read failure is not misrepresented as zero");
assert(fn.includes('href="#player/${encodeURIComponent(uid)}"'), "profile links to public player page");
assert(fn.includes('grid-area:stats') === false, "renderer does not inject layout styles");

const lastLayout = css.lastIndexOf("Personal Center refresh");
assert(lastLayout >= 0, "personal center layout override is present");
const layout = css.slice(lastLayout);
assert(layout.includes('"stats stats"'), "statistics row spans the dashboard width");
assert(layout.includes('grid-template-columns:repeat(4,minmax(0,1fr))'), "desktop metrics use four balanced columns");
assert(layout.includes("@media(max-width:520px)"), "small-screen layout has a dedicated breakpoint");
assert(layout.includes(".profile-dashboard-wallet-grid{grid-template-columns:1fr}"), "wallet cards stack on narrow phones");
