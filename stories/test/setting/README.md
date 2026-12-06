# Project settings and conventions

`setting/` is the single editable home for project rules and presentation configuration.

- `setting.txt`: project title, entry scenario, scenario/assets directories, and player UI config path.
- `player-ui.json`: dialogue window, nameplate, choices, and display geometry.
- `game-screens.json`: title, load/menu, and other front-end screens.
- `asset-folders.txt`: asset folder purpose and path conventions.
- `story-adaptation.md` (optional): work-specific adaptation/story agreements.
- `.novel/`: generated compiler indexes and build outputs; do not hand-edit generated files.

Paths in `setting.txt` are project-root relative. Paths to images in screen/UI JSON are relative to the project asset folder.
The display canvas size is owned by `player-ui.json`; `game-screens.json` reuses it and does not store another width/height pair.
`player-ui.json` may define `controls` (`enabled`, `anchor`, `buttons`) for Save/Load buttons above the dialogue. Each button supports pixel geometry, text/image/both display, normal/hover labels, images, and colors.
`game-screens.json` uses the initial screen when main.tds calls screen title. New projects include a Start screen; put startup video or demo commands before screen title in main.tds and story commands after it or in a later scene.
`game-screens.json` screens may use `role: "save-slots"` or `"load-slots"`;  `slotLayout` and `slotStyle` control the slot list. Missing slot screens and Pause-menu actions are supplied as defaults for older projects.
The entry scene is selected by `start_file`. Put title sequencing in main.tds and call screen title to display the configured initial screen.
Browser Save/Load slots use browser storage scoped to the project; Test-play has its own namespace. Native Save/Load uses the operating system user-data folder (or `NOVEL_SAVE_ROOT` when configured), so moving the package does not move its saves.
The editor exposes text, Markdown, and JSON files in this folder under Explorer → `setting/`.
