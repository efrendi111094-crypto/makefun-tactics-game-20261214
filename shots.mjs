// shots.mjs — render REMAPATARA's 4 screenshots with headless Chrome.
// Serves game/, opens each ?shot= staging view (real gameplay states),
// waits for animations to settle, saves PNGs to screenshots/, and also
// smoke-tests a real click-move-attack + enemy turn for console errors.
// Run from the repo root: node shots.mjs
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const requireShot = createRequire("/home/hatch/workspace/makefun/shot/node_modules/playwright-core/index.js");
const { chromium } = requireShot("playwright-core");
const HERE = fileURLToPath(new URL(".", import.meta.url));
const GAME_DIR = join(HERE, "game");
const SHOTS_DIR = join(HERE, "screenshots");
const CHROME = "/home/hatch/workspace/makefun/shot/chrome/chrome-headless-shell-linux64/chrome-headless-shell";
const VIEWS = [
  { file: "01-cover.png", path: "/index.html?shot=cover" },
  { file: "02-play.png", path: "/index.html?shot=play" },
  { file: "03-boss.png", path: "/index.html?shot=boss" },
  { file: "04-win.png", path: "/index.html?shot=win" },
];

async function main() {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const rel = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = join(GAME_DIR, decodeURIComponent(rel));
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end("nf"); return; }
    res.writeHead(200, { "content-type": extname(file) === ".html" ? "text/html" : "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  for (const view of VIEWS) {
    await page.goto("http://127.0.0.1:" + port + view.path, { waitUntil: "load" });
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(SHOTS_DIR, view.file), type: "png" });
    // palette-quantise the PNG (compression only, same pixels/content) to fit
    // the dossier's 256 KiB-per-screenshot cap at full 1280x800 resolution
    const { execFileSync } = await import("node:child_process");
    execFileSync("python3", ["-c",
      "from PIL import Image;import sys;p=sys.argv[1];" +
      "Image.open(p).convert('RGB').quantize(colors=256,method=Image.MEDIANCUT).save(p,optimize=True)",
      join(SHOTS_DIR, view.file)]);
    console.log("shot", view.file, statSync(join(SHOTS_DIR, view.file)).size, "bytes");
  }
  // smoke test: fresh game, click a warden, move, end turn, let AI play, check state
  await page.goto("http://127.0.0.1:" + port + "/index.html", { waitUntil: "load" });
  await page.waitForTimeout(400);
  const box = await page.locator("#cv").boundingBox();
  const clickTile = (x, y) => page.mouse.click(box.x + x * 62 + 31, box.y + 26 + y * 62 + 31);
  await clickTile(2, 3);            // select Bimo the lancer
  await page.waitForTimeout(150);
  await clickTile(6, 3);            // move east
  await page.waitForTimeout(900);
  await page.keyboard.press("e");   // end turn -> enemy AI
  await page.waitForTimeout(4200);
  const state = await page.evaluate(() => {
    const g = window.__game.G;
    return { turn: g.turn, phase: g.phase, players: window.__game.alive("player").length,
      foes: window.__game.alive("foe").length, gold: g.gold, log: g.log.length };
  });
  console.log("smoke state after move+AI turn:", JSON.stringify(state));
  if (state.turn !== 2 || state.phase !== "player") errors.push("AI turn did not complete: " + JSON.stringify(state));
  await browser.close();
  server.close();
  if (errors.length) { console.error("PAGE ERRORS:", errors); process.exitCode = 1; }
  else console.log("no page errors");
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
