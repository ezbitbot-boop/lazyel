import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { redactSecrets } from '../lib/guards/redact.mjs';
import { checkRun, openRun, recordStep, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

// Shapes only, built at run time so no token-looking literal sits in the repository.
const GH = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
const JWT = `eyJ${'hbGciOiJIUzI1'}.${'eyJzdWIiOiIxMjM0'}.${'SflKxwRJSMeKKF2Q'}`;

test('a token under its own authorization scheme is masked', () => {
  const secret = `abcdef01${'23456789'}`;
  assert.equal(redactSecrets(`Authorization: token ${secret}`).text, 'Authorization: token [가림]');
  assert.equal(redactSecrets('Authorization: token is required').count, 0);
});

test('only the secret value is masked; the key and ordinary numbers stay', () => {
  const { text, count } = redactSecrets(`auth ${GH}\nAuthorization: Bearer ${'x'.repeat(24)}\npassword="hunter22" tokens=118823\njwt ${JWT}`);
  assert.equal(count, 4);
  assert.equal(text, 'auth [가림]\nAuthorization: Bearer [가림]\npassword="[가림]" tokens=118823\njwt [가림]');
  assert.deepEqual(redactSecrets('pass 505, fail 0, 2.5s'), { text: 'pass 505, fail 0, 2.5s', count: 0 });
});

test('check logs, step records and the report never hold the token, and the report counts them', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: `using ${GH}\nok\n` }]) });
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const checked = checkRun(ctx);
  recordStep(ctx, { name: 'deploy', receipt: `url with token=${'s3cr3tvalue'}` });
  const { report } = reportRun(ctx, { did: [`password=${'hunter22'} 로 로그인을 고쳤다`] });

  const written = [
    readFileSync(join(opened.dir, checked.results[0].log), 'utf8'),
    readFileSync(join(opened.dir, 'steps.jsonl'), 'utf8'),
    readFileSync(join(opened.dir, 'run.json'), 'utf8'),
    readFileSync(join(opened.dir, 'report.md'), 'utf8'),
  ].join('\n');
  for (const secret of [GH, 's3cr3tvalue', 'hunter22']) assert.equal(written.includes(secret), false, secret);
  assert.match(report.text, /\n비밀값 가림: 3개 \(확인 로그·실행 기록·보고\)\n확인하지 못한 것/);
});

// Made up at run time for the same reason as above.
const VALUE = `Zx9${'kQ2mP7vR4tY8wB1n'}`;

test('a secret is masked under a JSON key, a prefixed variable, a Korean key, a flag and in a URL', () => {
  for (const line of [`{"password": "${VALUE}"}`, `{\\"api_key\\": \\"${VALUE}\\"}`, `OPENAI_API_KEY=${VALUE}`, `AWS_SECRET_ACCESS_KEY=${VALUE}/${VALUE}`, `"accessToken":"${VALUE}"`,
    `비밀번호: ${VALUE}`, `mysql --password ${VALUE}`, `redis://:${VALUE}@host:6379`, `postgres://user:p@${VALUE}@host/db`, `https://${VALUE}@github.com/a/b`,
    `authorization: bearer ${VALUE}`, `sk_${'live'}_${VALUE}`, `-----BEGIN RSA PRIVATE ${'KEY'}-----\n${VALUE}`]) {
    const { text, count } = redactSecrets(line);
    assert.equal(count, 1, line);
    assert.equal(text.includes(VALUE), false, text);
  }
});

test('the type of a parameter is no secret, in any language, and what follows a password still is', () => {
  for (const line of ['async function login(email: string, password: string): Promise<User> {', 'login(password: string | null): void', 'password: string[]): x', 'constructor(private token: string) {}', 'interface A { password: Secret<string>; token: SecretString }', 'const f = (password: Buffer): boolean =>',
    'fun login(password: String): User', 'fun login(token: String?): User? {', 'fun login(password: CharArray): Boolean = true', 'data class A(val password: String = "")', 'login(password: pwField)',
    'fn login(password: &str) -> bool {', 'fn login(user: &str, password: &str)', "fn f(password: &'a str)", 'fn f(token: &mut String)', 'fn f(token: Option<String>)', 'fn f(secret: &[u8]) {', 'fn f(token: impl Into<String>)', 'pub password: SecretString,',
    'func login(password: String) -> Bool {', 'func login(password: String!) {', 'func f(token: inout String) {', 'login(password: passwordField.text!)', 'init(token: Data?) {',
    'func Login(user string, password string) error {', 'token := os.Getenv("TOKEN")', 'Password: password,', 'type A struct { Token: []byte }',
    'def login(self, password: str):', 'def login(password: str) -> bool:', 'def f(password: str = None):', 'def f(token: Optional[str] = None):', 'def f(password: str | None):', 'password: SecretStr = Field()', 'def f(token: bytes):',
    'apiKey: process.env.API_KEY!,', 'apiKey: process.env.API_KEY!', 'password: config.password!)']) assert.equal(redactSecrets(line).text, line);
  for (const line of ['password: hunter22!', 'login(password: hunter22)', '비밀번호: abcd1234:', '(password: hunter2x)', 'DB_PASSWORD=&strong9', 'password: str0ng!pass', 'password: string1)', 'token: Xy12ab34cd56?']) assert.equal(redactSecrets(line).count, 1, line);
  // A key that was cut off is a key with the numbers of its lines as well.
  for (const mark of ['     2\t', '2:', '2- ', '+', 'k.pem:2:'.slice(6)]) assert.doesNotMatch(redactSecrets(`-----BEGIN PRIVATE ${'KEY'}-----\n${mark}${VALUE}${VALUE}`).text, /Zx9/, mark);
});

test('a type, a call, a variable, a placeholder and an amount are not secrets', () => {
  for (const line of ['password: string;', 'function f(token: string, secret: Buffer)', 'const token = getToken();', 'apiKey: process.env.API_KEY', 'password = os.environ["PW"]', "apiKey: 'PAYMENT_API_KEY'",
    'password=$DB_PASSWORD', 'token: <token>', 'api_key: YOUR_API_KEY', 'token: null', 'max_token: 4096', 'token === expected', 'password: 필수 입력', '비밀번호: 8자 이상', 'cli --token TOKEN']) {
    assert.deepEqual(redactSecrets(line), { text: line, count: 0 }, line);
  }
});

test('writing a type named password asks nobody; writing a key into a source file does', (t) => {
  const box = sandbox(t);
  const write = (text) => handle('PreToolUse', { cwd: box.workspace, conversationId: 'c-1',
    toolCall: { name: 'write_file', args: { TargetFile: join(box.workspace, 'src/login.ts'), CodeContent: text } } }, { LAZYEL_HOME: box.home }).decision;
  assert.equal(write('export interface Login {\n  user: string;\n  password: string;\n}\n'), 'allow');
  assert.equal(write(`export const settings = { "api_key": "${VALUE}" };\n`), 'ask');
});

test('masking a long line of separators ends in linear time', () => {
  const started = Date.now();
  for (const text of ['--a-'.repeat(50_000), 'aB3-_'.repeat(40_000)]) assert.equal(redactSecrets(text).count, 0);
  assert.ok(Date.now() - started < 3000);
});

test('a passphrase of several words and a URL password with a slash are masked; a message and a word are not', () => {
  for (const [line, secret] of [['passphrase: "correct horse battery staple"', 'battery'], ['{"password": "correct horse battery staple"}', 'battery'], [`password="ab\\"${VALUE}"`, VALUE],
    [`mysql://root:a/${VALUE}@db.internal:3306/x`, VALUE], [`DB_PASSWORD=abcd&${VALUE}`, VALUE]]) {
    const { text, count } = redactSecrets(line);
    assert.equal(count, 1, line);
    assert.equal(text.includes(secret), false, text);
  }
  for (const line of ['password: "Enter your password"', 'password: "must not be empty"', "token: 'Invalid token'", 'next token: identifier', 'token: end-of-file', 'http://localhost:3000/@scope/pkg', 'https://example.com:8080/a@b.com']) {
    assert.deepEqual(redactSecrets(line), { text: line, count: 0 }, line);
  }
  assert.equal(redactSecrets('https://a.test/?token=abcdefgh1&user=kim').text, 'https://a.test/?token=[가림]&user=kim');
});
