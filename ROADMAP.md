# Roadmap: the panel

No dates are promised. Phases are in order; a phase starts when the one it depends on is usable.

## Depends on

The local service of the main repository ([workbench/ROADMAP.md](https://github.com/scholay-workbench/workbench/blob/main/ROADMAP.md), line B): an HTTP and WebSocket door on the loopback address, opened with a session token.

## W1. Foundation

- The client: the protocol's wire format over WebSocket, with the same named operations and host requests the plugin uses.
- The design language of the Obsidian version, as tokens and base components that do not need Obsidian: page head, list, cards, gallery, columns.
- Interface text through the same catalogues (English, Chinese, Japanese).

## W2. Read-only pages

Projects, Library, a record, a source and its editions, the manuscript's whole text, Citations, Output. Each page is the Obsidian page's layout, chosen per page as it is there.

## W3. Working pages

- Change review: a proposal's differences, accept and decline.
- The Assistant: sessions, turns, asks and waiting marks.
- Data and analysis runs; builds and deliveries.
- Comments on the manuscript.

## W4. Writing

A manuscript editor for the shells that have none of their own (the browser and the desktop application): Markdown chapters with Scholay's citation and note syntax, saved through the engine as recorded versions.

## W5. Embedding

The panel as a package the desktop application and the VS Code webview load, with the host's own file dialogs and menus behind one small interface.
