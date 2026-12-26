# Portside

See which projects are using your local ports, alongside your Docker containers. Runs in the browser or the terminal. The interface is in Korean.

- Groups servers by project and shows the branch, uptime and memory of each
- Files Git worktrees under their main repository
- Stops servers and containers after a confirmation
- Flags servers still running from a deleted folder, and failing containers

## Install

Requires macOS and Node.js 20.11 or later. Docker is optional. There are no other dependencies.

```bash
git clone https://github.com/bebe217/portside.git
cd portside
npm link
```

To uninstall, run `npm unlink -g portside`.

## Usage

```bash
ports             # terminal view
ports web         # web dashboard at http://localhost:7777
ports | grep 3000 # plain list for scripts
```

Set `PORT` to run the dashboard on another port: `PORT=7788 ports web`.

| Key | Action |
| --- | --- |
| `↑` `↓` / `k` `j` | Move |
| `Enter` / `o` | Open in browser |
| `d` | Toggle details |
| `x` | Stop |
| `/` | Search (`Esc` clears) |
| `r` | Refresh |
| `q` | Quit |

## Notes

- A server belongs to the Git repository it was started in, or else to the nearest folder with a project file such as `package.json`.
- Servers receive `SIGTERM` and are never force-killed. Containers are stopped with `docker stop`.
- The dashboard listens on `127.0.0.1` only.
- Processes owned by other users may not appear.

## Development

Source is in `src/`, the web page in `public/`. Run the tests with `npm test`.

## License

[MIT](LICENSE)
