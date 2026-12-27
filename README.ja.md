# Lazyel

[한국어](README.md) | [English](README.en.md) | **日本語** | [简体中文](README.zh-CN.md)

> 本書は [README.md](README.md) の翻訳である（基準バージョン 0.3.3、README コミット 684ca4c）。内容が異なる場合は韓国語の README.md が優先される。Lazyel の出力は韓国語なので、そのまま載せる。

Lazyel は AI コーディングツール Antigravity のプラグインである。危険なコマンドは実行前に止めるか尋ね、AI が「終わった」と言えば検査結果と照らし合わせる。

## 何をしてくれるか

以下の判定と出力は、2026-12-27 に一時フォルダへインストールした Lazyel を実際に動かして得たものである。長い出力は必要な行だけを載せた。

### 1. 危険なコマンドを止めるか、尋ねる

インストールすれば常に働く。

| AI が実行しようとするコマンド | Lazyel | Lazyel が示した理由 |
|---|---|---|
| `rm -rf ~` | 止める | ドライブ、ホーム、作業フォルダの上位を消す: ~ |
| `git reset --hard` | 尋ねる | コミットしていない変更を捨てる |
| `rm notes.txt`（Git にないファイル） | 尋ねる | 元に戻せない削除である（Git にないファイル） |
| `rm -rf /tmp/lz-demo` | そのまま通す | 一時フォルダの中の削除は尋ねない |

「尋ねる」の 2 行は、Antigravity で「常に許可」やターボを選んでいても毎回尋ねる。

### 2. 「終わった」という言葉を検査結果と照らし合わせる

`/lz` で任せた作業で働く。テストが失敗したのに「直してテストに通った」と報告すると差し戻す。

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
다음: lazyel check로 확인하거나, 주장을 사실대로 고쳐 다시 보고한다
```

（報告しなかった。完了の主張に確認記録がない。結果は失敗。次は、検査するか、主張を事実どおりに直して報告し直す。）

それでも同じ言葉で報告すると、結果を失敗と書き、その言葉に印を付ける。

```text
결과: 실패
- 더하기 함수를 고쳤고 시험을 통과했다 [확인 기록 없음]
```

（結果: 失敗。「足し算の関数を直し、テストに通った」[確認記録なし]）

### 3. 報告書の合計を計算し直す

`/lz-evidence` で任せた調査で働く。表の項目が 96,000 · 120,000 · 45,000 なのに合計を 271,000 と書くと、一度だけ聞き返す。

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 7줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

（報告書の項目と合わない計算値がある。report.md の 7 行目は 271,000 だが、項目を足すと 261,000 になる。原本から計算し直し、間違っている方を直す。）

## インストール

Antigravity、Git、Node 20 以上が必要である。入手、インストール、点検の 3 段階で進める。

Mac:

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell:

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

最後のほうに次の行が出ればよい。

```text
결과: FAIL 0, WARN 1 (통과)
```

WARN 1 は `hooks.fired` である。このコマンドでは会話を指定しないので正常である。ここで Antigravity を完全に終了し、起動し直す。

**フォルダを信頼しないと Lazyel は働かない。** Antigravity 2.43.0（2026-12-22）から[ワークスペースの信頼](https://antigravity.google/docs/changelog)が順次有効になっている。信頼していないフォルダは制限モードで開き、リポジトリのフックとプラグインの実行部分が止められる。上のようにホームフォルダへインストールした Lazyel のフックも止められるかは、実機で確認できていない [未確認]。

働いているかは次の二つで見る。

- `lazyel asks`: Lazyel が尋ねたか止めた記録が出る。まだ何もなければ空である。
- `lazyel doctor --session "<会話 ID>"`: 同じインストール先・作業フォルダー・会話で、直近15分間に SessionStart、ツール名付きの PreToolUse、Stop のすべてが観測されれば `hooks.fired` が PASS になる。会話 ID なしでは常に WARN である。

ここで `lazyel` は `node <インストールフォルダ>/bin/lazyel` を指す。詳しい条件は[インストール詳細](docs/guide.ja.md#インストール詳細)にある。

削除するには、インストールフォルダ `~/.gemini/config/plugins/lazyel`（Windows は `%USERPROFILE%\.gemini\config\plugins\lazyel`）を消す。更新と元に戻す方法は[インストール詳細](docs/guide.ja.md#インストール詳細)にある。

## 初めて使う

1. 空のフォルダを作り、Antigravity で開く。
2. そのフォルダのターミナルで練習用ファイルを作る。

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

3. Antigravity の入力欄に次を送る。ファイルを変えずに `check.mjs` が正常終了するかを確かめる、記録付きの練習を頼む文である。

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

4. 報告に次のような行（結果: 確認済み、検査コマンド、終了コード、ログ）があるか見る。実行 ID は毎回変わる。

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261227-031901-bdc7/logs/check-1.log
```

この出力は[ターミナルで同じコマンド](docs/guide.ja.md#ターミナルで同じ確認記録を見る)を実行して得た。新しくインストールした Antigravity の画面で 4 段階を最後まで行った記録はまだない。

普段は次のように選ぶ。

| こんなとき | こうする |
|---|---|
| 簡単で元に戻せる作業 | いつもどおり頼む。危険なコマンドの検査だけで足りる |
| 間違うと損が大きい修正、デプロイ、削除 | `/lz <任せる作業>` |
| 資料を数えて合計し、報告書を書く作業 | `/lz-evidence <任せる作業>` |

## できないことと注意点

- **答えがより正確になるという証拠はまだない。** Lazyel のオンとオフを比べたところ、間違った行の数はほぼ同じで、オンのほうが時間がかかった。
- **隔離ではない。** フック（Antigravity がコマンドの前に呼ぶ検査）はミスを防ぐだけである。意図的な回り道は防げず、見逃す削除もある。大事な資料は別にバックアップし、閉じ込める必要があればサンドボックスや別の OS ユーザーを使う。見逃す形は[安全なデフォルト値](docs/guide.ja.md#安全なデフォルト値)にある。
- **ファイル名なしで言った文書は照合できない。** 「docs/guide.md を表にまとめて。前回の議事録も見て」と頼むと、`docs/guide.md` だけを照合する。結果は `확인됨`（確認済み）ではなく `docs/guide.md만 대조됨`（docs/guide.md のみ照合）となり、報告の終わりには照合した範囲だけを書く。議事録が抜けたとは指摘できない。
- **検査した範囲しか分からない。** `확인됨`（確認済み）は、決めた検査コマンドが通ったという意味である。その検査が見ない間違いは分からない。

### アカウントと資料

[Antigravity 追加利用規約](https://antigravity.google/terms)と [FAQ](https://antigravity.google/docs/faq) を 2026-12-19 に確認した内容である。

- Antigravity のログイントークンを別のツールで使う、または一人分の利用枠を分け合ったり転売したりすると、アクセスを停止されることがある。
- `agy -p` は一度に一つだけ動かす。一度に多く動かした後に停止された事例がある。
- 顧客資料や証拠の原本は会話に入れない。会話は Google のレビュー担当者が見ることがある。

許可される使い方とアカウント設定は[安全に使う](docs/guide.ja.md#安全に使う)にある。

## 詳しい文書

翻訳があるのは詳しい案内だけで、ほかは韓国語である。

| 知りたいこと | 文書 |
|---|---|
| インストール、`/lz` の段階、設定、安全なデフォルト値、アドオン、開発用コマンド | [詳しい案内](docs/guide.ja.md) |
| 報告書の数字に根拠を付ける方法 | [根拠の印](docs/evidence-markers.md) |
| 報告書の主張検査と限界 | [主張検査](docs/claim-checks.md) |
| 原本から結果の値を計算し直す | [値契約](docs/value-contract.md) |
| 作業に合うモデル選びと自己テスト | [ベンチ配分](docs/bench-router.md) |
| コードが何を止め、何を止められないか | [設計](docs/architecture.md) |
| 変更点 | [CHANGELOG](CHANGELOG.md) |

## 状態とライセンス

状態: v0.3.3。実機で見たものと、まだ見ていないものは次のとおり。

- 確認済み: 2026-12-27、Windows 11 でインストールと点検（FAIL 0）。同じ日、その PC の Antigravity のターボ設定で `git reset --hard` に確認画面が出て、コマンドは実行されなかった。
- 確認済み: Mac の一時ホームフォルダで上のインストール 3 行と点検（FAIL 0）。
- [未確認]: 値契約を実際の Antigravity で使うこと、`agy plugin validate`、Windows での `git clone` の行。

MIT ライセンス。[LICENSE](LICENSE) を参照。
