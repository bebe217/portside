#!/usr/bin/env node
const HELP = `사용법
  ports        터미널에서 포트와 도커 컨테이너를 봐요
  ports web    웹 대시보드를 켜요 (http://localhost:7777)
  ports help   이 도움말을 봐요`;

const [command, ...rest] = process.argv.slice(2);

if (command === undefined) {
  await import('./src/tui.mjs');
} else if (command === 'web' && !rest.length) {
  // The dashboard groups servers by folder, so run it from its own one wherever it was typed.
  process.chdir(import.meta.dirname);
  await import('./src/server.mjs');
} else if (['help', '--help', '-h'].includes(command)) {
  console.log(HELP);
} else {
  console.error(`알 수 없는 명령이에요: ${[command, ...rest].join(' ')}\n\n${HELP}`);
  process.exit(1);
}
