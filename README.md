# Scholay Workbench: the panel

学术工作台的面板：同一套界面，供浏览器、桌面应用和 VS Code 使用。

The interface of [Scholay Workbench](https://github.com/scholay-workbench/workbench) as a web application. The engine's local service serves it, so a person, or an agent working beside them, opens the workbench at a local address in any browser; the desktop application and the VS Code extension show the same panel in their own windows.

## State

Nothing is built here yet. The interface exists today as the Obsidian plugin's views, in `apps/obsidian/` of the main repository, written against Obsidian's own API. This repository is where those pages are rebuilt without that dependency. `ROADMAP.md` says in what order.

## What it will not do

The panel holds no rule. It calls the engine's named operations through the protocol and answers the engine's requests; whatever it shows, the engine decided.

## The family

| Repository | What it is |
| --- | --- |
| [workbench](https://github.com/scholay-workbench/workbench) | The engine, its rules and its protocol; the command line and the local service |
| [workbench-web](https://github.com/scholay-workbench/workbench-web) | The panel: one interface for the browser, the desktop application and VS Code |
| [workbench-obsidian](https://github.com/scholay-workbench/workbench-obsidian) | The Obsidian plugin |
| [workbench-desktop](https://github.com/scholay-workbench/workbench-desktop) | The desktop application |
| [workbench-vscode](https://github.com/scholay-workbench/workbench-vscode) | The VS Code extension |
| [workbench-examples](https://github.com/scholay-workbench/workbench-examples) | Sample projects |

The whole plan, with the order the lines depend on each other in, is in [workbench/ROADMAP.md](https://github.com/scholay-workbench/workbench/blob/main/ROADMAP.md).

## Licence

MIT. See `LICENSE`.
