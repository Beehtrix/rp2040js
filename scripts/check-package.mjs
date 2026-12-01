import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageName = '@cp949/rp2040js';
// exports 맵에 서브패스를 더하거나 빼면 이 목록과 진입점 검사를 함께 고친다.
const subpaths = ['.', './gdb-tcp-server'];

const packageDir = fileURLToPath(new URL('../packages/rp2040js/', import.meta.url));
const temporaryDir = mkdtempSync(join(tmpdir(), 'rp2040js-package-'));

try {
  const [npm, ...npmArgs] =
    process.platform === 'win32'
      ? [process.execPath, join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')]
      : ['npm'];
  // prepack 빌드를 건너뛴다. 검사 전에 pnpm build로 만든 dist를 그대로 묶는다.
  const [archive] = JSON.parse(
    execFileSync(
      npm,
      [...npmArgs, 'pack', '--ignore-scripts', '--json', '--pack-destination', temporaryDir],
      {
        cwd: packageDir,
        encoding: 'utf8',
      },
    ),
  );
  assert.equal(archive.name, packageName);
  const paths = archive.files.map(({ path }) => path);
  const files = new Set(paths);
  for (const path of ['LICENSE', 'README.md', 'package.json', 'dist/cjs/package.json']) {
    assert(files.has(path), `패키지 파일 누락: ${path}`);
  }
  // 소스, 테스트, 테스트 보조 코드, 개발 스크립트는 배포하지 않는다.
  assert.deepEqual(
    paths.filter((path) =>
      /(^|\/)(src|test-utils|debug|build-scripts|node_modules)\/|\.spec\./.test(path),
    ),
    [],
    '배포하지 않는 파일이 패키지에 포함됨',
  );
  assert.deepEqual(
    paths.filter((path) => !path.startsWith('dist/')).sort(),
    ['LICENSE', 'README.md', 'package.json'],
    'dist 밖의 파일이 패키지에 포함됨',
  );

  const manifestPath = join(temporaryDir, 'package.json');
  writeFileSync(manifestPath, '{"private":true}\n');
  execFileSync(
    npm,
    [
      ...npmArgs,
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      join(temporaryDir, archive.filename),
    ],
    { cwd: temporaryDir, stdio: 'pipe' },
  );
  const require = createRequire(manifestPath);
  // exports 맵이 package.json과 LICENSE를 내보내지 않으므로 설치 경로에서 직접 읽는다.
  const installedDir = join(temporaryDir, 'node_modules', packageName);
  const manifest = JSON.parse(readFileSync(join(installedDir, 'package.json'), 'utf8'));
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.main, './dist/cjs/index.js');
  assert.equal(manifest.module, './dist/esm/index.js');
  assert.equal(manifest.typings, './dist/cjs/index.d.ts');
  // scope 패키지는 이 값이 없으면 비공개로 게시된다.
  assert.equal(manifest.publishConfig?.access, 'public');
  assert.equal(
    readFileSync(join(installedDir, 'LICENSE'), 'utf8'),
    readFileSync(new URL('../LICENSE', import.meta.url), 'utf8'),
  );

  // exports의 모든 조건이 tarball 안의 파일을 가리켜야 한다.
  assert.deepEqual(Object.keys(manifest.exports), subpaths);
  for (const subpath of subpaths) {
    for (const condition of ['import', 'require']) {
      for (const kind of ['types', 'default']) {
        const target = manifest.exports[subpath][condition]?.[kind];
        assert(target, `exports 누락: ${subpath} ${condition}.${kind}`);
        assert(files.has(target.replace(/^\.\//, '')), `exports 대상 누락: ${target}`);
      }
    }
  }

  // ESM import와 CJS require가 같은 이름을 내보내는지 확인한다.
  const specifiers = subpaths.map((subpath) => packageName + subpath.slice(1));
  const esmProbe = join(temporaryDir, 'esm-probe.mjs');
  writeFileSync(
    esmProbe,
    specifiers.map((specifier, i) => `export * as m${i} from '${specifier}';\n`).join(''),
  );
  const esm = await import(pathToFileURL(esmProbe).href);
  const cjs = specifiers.map((specifier) => require(specifier));
  specifiers.forEach((specifier, i) => {
    const esmNames = Object.keys(esm[`m${i}`]).sort();
    assert(esmNames.length > 0, `ESM 내보내기 없음: ${specifier}`);
    assert.deepEqual(
      Object.keys(cjs[i])
        .filter((name) => name !== '__esModule')
        .sort(),
      esmNames,
      `ESM과 CJS의 내보내기 이름이 다름: ${specifier}`,
    );
  });
  // 두 형식에서 같은 동작을 확인한다. GDBTCPServer는 포트를 열므로 생성하지 않는다.
  for (const [{ RP2040, Simulator }, { GDBTCPServer }] of [
    [esm.m0, esm.m1],
    [cjs[0], cjs[1]],
  ]) {
    const mcu = new RP2040();
    mcu.writeUint32(0x20000000, 0x12345678);
    assert.equal(mcu.readUint32(0x20000000), 0x12345678);
    assert(new Simulator().rp2040 instanceof RP2040);
    assert.equal(typeof GDBTCPServer, 'function');
  }
  // 두 형식은 모듈이 분리되어 클래스가 서로 다르다.
  assert.notEqual(esm.m0.RP2040, cjs[0].RP2040);

  // 게시되는 선언 파일을 검사하려고 설치한 패키지를 기준으로 컴파일한다.
  // nodenext에서 .mts는 import 조건, .cts는 require 조건의 타입을 읽는다.
  for (const extension of ['mts', 'cts']) {
    copyFileSync(
      new URL('./package-types-consumer.ts', import.meta.url),
      join(temporaryDir, `consumer.${extension}`),
    );
  }
  const workspaceRequire = createRequire(join(packageDir, 'package.json'));
  writeFileSync(
    join(temporaryDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'es2022',
        module: 'nodenext',
        moduleResolution: 'nodenext',
        lib: ['es2022'],
        // 선언 파일이 net과 setTimeout 타입을 쓴다. 사용자는 Node 타입을 함께 설치한다.
        typeRoots: [dirname(dirname(workspaceRequire.resolve('@types/node/package.json')))],
        types: ['node'],
      },
      files: ['consumer.mts', 'consumer.cts'],
    }),
  );
  const typescriptManifest = workspaceRequire.resolve('typescript/package.json');
  const tsc = join(dirname(typescriptManifest), workspaceRequire(typescriptManifest).bin.tsc);
  try {
    execFileSync(process.execPath, [tsc, '-p', 'tsconfig.json'], {
      cwd: temporaryDir,
      stdio: 'pipe',
    });
  } catch (error) {
    assert.fail(`공개 진입점 타입 검사 실패:\n${error.stdout}${error.stderr}`);
  }
  console.log(`${archive.filename}: 파일 ${archive.files.length}개`);
  console.log(`서브패스: ${subpaths.join(', ')} (ESM import, CJS require, 타입 .mts·.cts)`);
  console.log('rp2040js tarball 설치, 진입점, 라이선스, ESM·CJS 실행과 공개 타입 확인');
} finally {
  rmSync(temporaryDir, { recursive: true, force: true });
}
