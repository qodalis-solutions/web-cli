import { useEffect, useState } from "react";
import {
  Cli,
  CliConfigProvider,
  CliPanel,
  type CliPanelOptions,
} from "@qodalis/react-cli";
import "@qodalis/cli-panel/assets/cli-panel.css";
import { guidModule } from "@qodalis/cli-guid";
import { regexModule } from "@qodalis/cli-regex";
import { textToImageModule } from "@qodalis/cli-text-to-image";
import { speedTestModule } from "@qodalis/cli-speed-test";
import { browserStorageModule } from "@qodalis/cli-browser-storage";
import { fullPreset } from "@qodalis/cli-preset-full";
import { todoModule } from "@qodalis/cli-todo";
import { curlModule } from "@qodalis/cli-curl";
import { passwordGeneratorModule } from "@qodalis/cli-password-generator";
import { chartModule } from "@qodalis/cli-chart";
import { qrModule } from "@qodalis/cli-qr";
import { yesnoModule } from "@qodalis/cli-yesno";
import { serverLogsModule } from "@qodalis/cli-server-logs";
import { accessDemoModule, demoUsersModules, mountUsersModeSwitcher } from "./users-mode";
import { filesModule } from "@qodalis/cli-files";
import { snakeModule } from "@qodalis/cli-snake";
import { tetrisModule } from "@qodalis/cli-tetris";
import { game2048Module } from "@qodalis/cli-2048";
import { minesweeperModule } from "@qodalis/cli-minesweeper";
import { wordleModule } from "@qodalis/cli-wordle";
import { scpModule } from "@qodalis/cli-scp";
import { wgetModule } from "@qodalis/cli-wget";
import { sudokuModule } from "@qodalis/cli-sudoku";
import { jobsModule } from "@qodalis/cli-server-jobs";
import { encodeModule } from "@qodalis/cli-encode";
import { markdownModule } from "@qodalis/cli-markdown";
import { dataExplorerModule } from "@qodalis/cli-data-explorer";
import { aiModule } from "@qodalis/cli-ai";
import {
  CliLogLevel,
  type CliOptions,
  type ICliModule,
  type ICliExecutionContext,
} from "@qodalis/cli-core";
import { langEsModule } from "@qodalis/cli-lang-es";
import { langFrModule } from "@qodalis/cli-lang-fr";
import { langDeModule } from "@qodalis/cli-lang-de";
import { langPtModule } from "@qodalis/cli-lang-pt";
import { langItModule } from "@qodalis/cli-lang-it";
import { langJaModule } from "@qodalis/cli-lang-ja";
import { langKoModule } from "@qodalis/cli-lang-ko";
import { langZhModule } from "@qodalis/cli-lang-zh";
import { langRuModule } from "@qodalis/cli-lang-ru";
import { langRoModule } from "@qodalis/cli-lang-ro";
import { CliInputDemoCommandProcessor } from "./processors/cli-input-demo-command-processor";

/**
 * Example background services module demonstrating both execution modes:
 *   - "heartbeat" runs on the main thread (uses ctx.createInterval)
 *   - "ticker" runs in a Web Worker (uses workerFactory)
 */
const backgroundServicesDemo: ICliModule = {
  apiVersion: 3,
  name: "background-services-demo",
  description: "Demonstrates background services on main thread and in a Web Worker",
  async onAfterBoot(context: ICliExecutionContext) {
    // 1. Main-thread daemon: heartbeat (logs every 10s)
    context.backgroundServices.register({
      name: "heartbeat",
      description: "Main-thread daemon — logs a heartbeat every 10s",
      type: "daemon",
      async onStart(ctx) {
        ctx.log("Heartbeat service started (main thread)");
        ctx.createInterval(() => {
          ctx.log(`Heartbeat: ${new Date().toLocaleTimeString()}`);
        }, 10000);
      },
      async onStop(ctx) {
        ctx.log("Heartbeat service stopped");
      },
    });

    // 2. Worker daemon: ticker (ticks every 5s in a Web Worker)
    context.backgroundServices.register({
      name: "ticker",
      description: "Worker daemon — ticks every 5s in a dedicated Web Worker",
      type: "daemon",
      workerCompatible: true,
      workerFactory: () =>
        new Worker(new URL("./workers/ticker.worker.ts", import.meta.url), {
          type: "module",
        }),
      // Main-thread fallback if Workers are unavailable
      async onStart(ctx) {
        let count = 0;
        ctx.log("Ticker started (main-thread fallback)");
        ctx.createInterval(() => {
          count++;
          ctx.log(`Tick #${count} from main thread (fallback)`);
        }, 5000);
      },
      async onStop(ctx) {
        ctx.log("Ticker stopped");
      },
    });

    // Auto-start both
    await context.backgroundServices.start("heartbeat");
    await context.backgroundServices.start("ticker");
  },
};

const modules: ICliModule[] = [
  filesModule,
  guidModule,
  regexModule,
  textToImageModule,
  speedTestModule,
  browserStorageModule,
  ...fullPreset,
  todoModule,
  curlModule,
  passwordGeneratorModule,
  chartModule,
  qrModule,
  yesnoModule,
  serverLogsModule,
  snakeModule,
  tetrisModule,
  game2048Module,
  minesweeperModule,
  wordleModule,
  scpModule,
  wgetModule,
  sudokuModule,
  jobsModule,
  encodeModule,
  markdownModule,
  dataExplorerModule,
  aiModule,
  // Users/auth wiring chosen from the URL: ?users=none|local|server&server=node
  ...demoUsersModules(),
  accessDemoModule,
  {
    apiVersion: 3,
    name: "input-demo",
    processors: [new CliInputDemoCommandProcessor()],
  },
  backgroundServicesDemo,
  langEsModule,
  langFrModule,
  langDeModule,
  langPtModule,
  langItModule,
  langJaModule,
  langKoModule,
  langZhModule,
  langRuModule,
  langRoModule,
];

const options: CliOptions = {
  logLevel: CliLogLevel.DEBUG,
  packageSources: {
    primary: "local",
    sources: [{ name: "local", url: "http://localhost:3000/", kind: "file" }],
  },
  servers: [
    { name: "dotnet", url: "http://localhost:8046" },
    { name: "node", url: "http://localhost:8047" },
    { name: "python", url: "http://localhost:8048" },
  ],
};

// The panel's theme comes from the page (a host setting): ?theme=light|dark|auto|<terminal theme>|custom
const customTheme: CliPanelOptions["theme"] = {
  base: "light",
  colors: { accent: "#0f766e", headerBackground: "#f0fdfa", border: "#99f6e4" },
  radius: "10px",
};
const demoThemes = ["dark", "light", "auto", "dracula", "nord", "solarizedLight", "custom"];
const params = new URLSearchParams(location.search);

function App() {
  useEffect(() => mountUsersModeSwitcher(), []);
  const [theme, setTheme] = useState(params.get("theme") ?? "dark");
  const panelOptions: CliPanelOptions = {
    position: (params.get("position") as CliPanelOptions["position"]) ?? "right",
    isHidden: true,
    persistTabs: true,
    theme: theme === "custom" ? customTheme : theme,
  };
  return (
    <CliConfigProvider modules={modules} options={options}>
      <Cli />
      <label className="demo-theme-picker">
        Panel theme
        <select value={theme} onChange={(e) => setTheme(e.target.value)}>
          {demoThemes.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <CliPanel options={panelOptions} />
    </CliConfigProvider>
  );
}

export default App;
