// [SERVER_JAR=<jar>] [SERVER_PORT=<port>] node refgen.mjs <seed> <chunkX0> <chunkZ0> <chunkX1> <chunkZ1> — generate a reference world with the
// official server, from inside the tools folder (default jar server-26.3.jar)
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
// the seed stays a string: a 64-bit seed loses digits as a Number
const seed = process.argv[2], [cx0, cz0, cx1, cz1] = process.argv.slice(3, 7).map(Number), dir = path.resolve(`server-${seed}`);
fs.mkdirSync(dir, {recursive: true});
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');   // accepted by the user for local reference generation
fs.writeFileSync(path.join(dir, 'server.properties'), [`level-seed=${seed}`, 'online-mode=false', `server-port=${process.env.SERVER_PORT ?? 25599}`, 'enable-rcon=false', 'view-distance=3', 'simulation-distance=3',
  'spawn-protection=0', 'max-players=1', 'generate-structures=true', 'enable-query=false', 'region-file-compression=deflate', 'pause-when-empty-seconds=-1', 'difficulty=peaceful', 'max-tick-time=-1'].join('\n') + '\n');
// the JDK here or one folder up (run from tools/mc-26.4 with SERVER_JAR=server-26.4.jar)
const jdk = ['.', '..'].flatMap(d => fs.readdirSync(d).filter(n => n.startsWith('jdk-25')).map(n => path.join(d, n)))[0];
const p = spawn(path.resolve(jdk, 'bin/java.exe'), ['-Xmx3G', '-jar', path.resolve(process.env.SERVER_JAR ?? 'server-26.3.jar'), '--nogui'], {cwd: dir});
let buf = '', stage = 0; const t0 = Date.now();
const send = c => { p.stdin.write(c + '\n'); };
p.stdout.on('data', d => { buf += d; const s = d.toString(); if (/ERROR|Exception/.test(s)) process.stdout.write(s);
  if (stage === 0 && /Done \(/.test(buf)) { stage = 1; console.log('server up after', ((Date.now() - t0) / 1000).toFixed(0), 's; generating chunks…');
    for (let x = cx0; x <= cx1; x += 16) for (let z = cz0; z <= cz1; z += 16) send(`forceload add ${x * 16} ${z * 16} ${Math.min(cx1, x + 15) * 16 + 15} ${Math.min(cz1, z + 15) * 16 + 15}`);
    send('save-all flush'); }
  if (stage === 1 && /Saved the game/.test(s)) { stage = 2; console.log('saved after', ((Date.now() - t0) / 1000).toFixed(0), 's'); send('stop'); } });
p.stderr.on('data', d => process.stdout.write(d.toString()));
p.on('exit', c => { console.log('server exited', c); const r = path.join(dir, 'world/region'); if (fs.existsSync(r)) console.log(fs.readdirSync(r).join(' ')); });
