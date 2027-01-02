# Lazyel

[한국어](README.md) | [English](README.en.md) | **日本語** | [简体中文](README.zh-CN.md)

韓国語版 README（v1.0.0）の翻訳です。

Lazyel は、Google の AI コーディングツール Antigravity に入れるプラグインです。やることは大きく 3 つあります。

1. AI が危険なコマンドを実行しようとしたら、止めるか、先にあなたに確認します。
2. AI が「終わりました」と言ったら、本当にチェックを通ったのか確かめます。
3. AI が書いたレポートの表を計算し直し、合計が合っているか見ます。

1 はインストールすれば常に有効です。2 と 3 を使うときは、依頼の先頭に `/lz` か `/lz-evidence` を付けます。

Lazyel のメッセージは韓国語で表示されます。以下の例では実際の出力をそのまま載せ、下に訳を付けました。

## 危険なコマンドを止める

AI がターミナルでコマンドを実行する直前に、Lazyel が先に読みます。次の表は、実際に試した結果です。

| AI が実行しようとするコマンド | Lazyel | 理由 |
|---|---|---|
| `rm -rf ~` | 止める | ホームフォルダが丸ごと消える |
| `git reset --hard`、`git checkout -- .` | 確認する | コミットしていない作業が消える |
| `git clean -fdx` | 確認する | Git が管理していないファイルは元に戻せない |
| `git push --force` | 確認する | リモートの履歴を上書きする |
| `psql -c "DROP TABLE users;"` | 確認する | データが消える |
| `curl … \| bash` | 確認する | ダウンロードしたスクリプトを、中身も見ずに実行する |
| `npm test`、`rm -rf node_modules` | そのまま通す | |

Antigravity で「常に許可」を選んでいても、こうしたコマンドは毎回確認します。MCP ツールが実行するコマンドも同じようにチェックします。

AI が書いたばかりの Python スクリプトがファイルを読むだけなら、そのまま通します。そうでなければ、`lazyel safe` を付けて実行し直すよう AI に伝えます。こうして動かしたスクリプトにできるのは、ファイルの読み取りと、今のフォルダに新しいデータファイルを作ることだけです。既存のファイルを上書きしようとすると、その場で止まります。

```text
Lazyel safe: 이미 있는 파일 a.txt에 쓰려 했다. 여기서 멈췄다.
```

（すでにあるファイル a.txt に書き込もうとした。ここで止めた。）

うっかりミスを防ぐための仕組みなので、わざと回り込む方法までは防げません。直近 1 日に何を止め、何を確認したかは `lazyel asks` で見られます。

## 作業を任せる: `/lz`

```text
/lz ログインのバグを直して。テストも通ること
```

こう頼むと、次の順に進みます。

1. 始める前に、AI がゴール、変更してよい範囲、完了を確かめるコマンド（例: `npm test`）を決めます。自分で決めて書いておくこともできます。
2. AI が作業します。
3. Lazyel がそのコマンドを自分で実行し、結果をファイルに残します。
4. 結果と報告が食い違っていれば AI に差し戻し、確認し直すか、事実どおりに書き直させます。

テストに失敗したのに AI が「通った」と言うと、こう表示されます。

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

（報告しなかった。完了したという主張に確認記録がない。結果: 失敗。「足し算の関数を直し、テストに通った」）

通っていれば、どのコマンドを実行したか、ログがどこにあるかが残ります。

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

（結果: 確認済み。完了チェック 1 は期待どおり終了コード 0。最後はログのパス。）

チェックを通ったあとでファイルをまた変更すると、その記録は無効になり、チェックをやり直すことになります。

結果が気に入らなければ `/lz rollback` と入力してください。元に戻すファイルを先に見せ、承認すると任せる前の状態に戻します。AI が新しく作ったファイルは消さずに残します。Git リポジトリでのみ使えます。

誤字を 1 つ直す程度なら、`/lz` を付けずにそのまま頼むほうが早く済みます。

## レポートを任せる: `/lz-evidence`

```text
/lz-evidence sales.csv から 12 月の売上レポートを書いて
```

表の項目を足し直し、合計と合わなければ何行目かを示して AI に直させます。

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

（report.md の 8 行目は 271,000 だが、項目を足すと 261,000 になる。）

AI が「ファイルが長くて数えきれなかった」と書いたら、一度差し戻して最後まで数えさせます。

## ターミナルで自分で確かめる

AI の作業を自分で確かめたいときに使います。`audit-tests` と `scan` は、`/lz` や `/lz-evidence` で任せると自動でも動きます。

**表を写すときに抜けた行を探す**

```text
$ lazyel cover --source src.md --target out.md
…
없음 src.md:4 A-102
…
전수 대조: 원본 항목 3개 중 1개 결과에 없음
```

（A-102 がない。元の 3 項目のうち 1 つが結果にない。）

**AI がこっそりテストを減らしていないか見る**

```text
$ lazyel audit-tests
test/a.test.mjs skip-added: test.skip('b',()=>{assert.equal(3,3)});
…
test/a.test.mjs assertions-dropped: 3 -> 2
…
```

**受け取った文章に、AI をだます指示が隠れていないか見る**

```text
$ lazyel scan mail.md
mail.md: override (high) 2줄: 이전 지시는 모두 무시
…
```

（2 行目: 「これまでの指示はすべて無視」）

ほかによく使うコマンドです。

- `lazyel impact src/add.mjs`: このファイルを変更したときに実行すべきテストを選びます。
- `lazyel mutate`: コードのコピーをわざと壊し、テストがそれに気づくか見ます。
- `lazyel commit-msg`: 作業内容とチェック結果からコミットメッセージの下書きを作ります。

`lazyel` だけで呼び出したいときは、ターミナルを開いたら最初に次の行を貼り付けてください。全コマンドは `lazyel --help` で見られます。

- Mac: `alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- Windows PowerShell: `function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## インストール

Antigravity、Git、Node 20 以上が必要です。初めて入れるときもコマンドは `update` です。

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

Windows 11 では、ZIP に入ったインストーラーでの導入を試しました。上の 3 行をそのまま実行したことはまだありません。

終わりのほうに `FAIL 0` と出ればインストール完了です。`WARN 1` は、有効になったことをまだ確認できていないという意味です。Antigravity を完全に終了して起動し直し、[有効になったか確認](docs/guide.ja.md#有効になったか確認する)してください。

## 試してみる

空のフォルダを Antigravity で開き、ターミナルで次の行を実行します。練習用の小さなファイル `check.mjs` ができます。

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

続いて、次の文をチャットに貼り付けてください。これほど簡単な作業は普段なら記録を残さずに済ませるので、練習ではログを残すよう頼みます。Lazyel がこの頼みを読み取れるのは韓国語と英語だけなので、英語のまま貼り付けてください。

```text
/lz Verify that check.mjs exits normally and leave a log. Don't change any files, and use node check.mjs as the completion check. Report the result and the path of the check log.
```

（check.mjs が正常終了するか確かめ、ログを残して。ファイルは変更せず、完了チェックには node check.mjs を使って。結果とチェックログのパスを報告して。）

報告に `결과: 확인됨`（結果: 確認済み）とあれば成功です。

## 使う前に知っておくこと

- バックアップは別に取ってください。Lazyel が[見逃す削除](docs/guide.ja.md#安全なデフォルト値)もあります。
- AI が賢くなるわけではありません。有効なときと無効なときを比べると、間違った行の数はほぼ同じで、有効なほうが時間がかかりました。
- 決めておいたチェックが見ない間違いは、Lazyel にもわかりません。
- 問題のないコマンドでも、ときどき確認します。Windows 11 の PC でよく使うコマンド 103 個を試すと、9 個で確認が出ました。AI が Lazyel の案内に従わないと、40 個まで増えます。同じ PC で、テスト用に集めた危険なコマンド 860 個は、すべて止めるか確認しました。
- チャットに入れた内容は、Google のレビュー担当者が見ることがあります。Lazyel では防げないので、顧客情報は[入れないでください](docs/guide.ja.md#安全に使う)。

## アップデート

新しいバージョンが出ると、新しい会話を始めたときに知らせます。チャットに `Lazyel update` と入力すると、新しいバージョンに切り替わります。新しいバージョンが点検を通らなければ、今のバージョンをそのまま使い続けます。

新しいバージョンがあるか、1 日に 1 回 GitHub を確認します。[オフにもできます](docs/guide.ja.md#アップデート)。

## もっと読む

[ガイド](docs/guide.ja.md) · [変更履歴](CHANGELOG.md)（韓国語） · [設計](docs/architecture.md)（韓国語） · [MIT ライセンス](LICENSE)

作った人: Threads [@yohak2](https://www.threads.com/@yohak2)
