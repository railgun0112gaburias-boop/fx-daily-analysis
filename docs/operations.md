# 毎朝のFX分析の運用と障害確認

## 時刻と実行結果

- 利用者への朝の確認は08:00 JSTを基準にします。GitHub Actionsの取得機会は毎日05:17・06:17・07:17・07:47 JSTです。
- GitHubのscheduleは開始時刻を保証しません。複数回の起動機会は遅延対策ですが、08:00までの完了を保証するものではありません。
- 直近に実測した旧07:07設定の開始は、2026年12月1日08:16、2日08:48、3日08:59 JSTでした。単に当日の日付が入ったファイルや緑色の過去ジョブを見ただけで、今朝の更新完了とは判定できません。
- `reports/status.json`、`reports/latest.json`、各足の最新確定日時を毎回照合します。`market_closed`は取引時間に基づく休場、`failed`は取得・生成失敗、`partial`は一部のみ利用可能という区別です。
- 当日分が未実行・実行中・失敗・未公開なら、その状態を明記します。08:00の時点で取得できていない相場や画像を前日のファイルから補って現在値としません。
- 朝の確認で鮮度を満たさない場合、既存の朝タスクは`requests/refresh.json`へ実行固有のrequestId・現在UTCを記録できます。mainへのこの変更を標準のpushイベントとして受け取り、cronの遅延とは独立して再取得を要求します。1回の朝タスクにつき要求は最大1回とし、最大4分間、30秒間隔で対応するコミットのActions実行と結果を確認します。時間内に完了しなければ未更新と報告し、再要求のループは行いません。

## どのコードを実行し、何を公開したか

ワークフローはイベントの`github.sha`を明示してcheckoutします。公開直前に、そのSHAとチェックアウト済みHEAD、リモートmainを照合します。mainが進んでいた場合、古いコードで生成した結果は公開しません。GitHubへforce pushや自動rebaseを行いません。

`latest.json`と`status.json`の実行ID・試行番号・生成時刻の一致も公開直前に確認します。通常のpushが競合した場合は失敗となり、他のコミットやレポートを上書きしません。新しいmainに対する次の定時実行、またはmainを指定した手動実行で再取得してください。

`quick_check`やmain以外の手動実行は、本番レポートを書き換えません。修正コード・テスト・依存設定・workflow・`.github/scripts/`・`requests/refresh.json`をmainへpushすると、そのコミットに対する処理を開始します。レポートだけの自動コミットは新たな解析実行を発生させません。

**古い失敗ジョブの再実行は、その古い実行のSHAを再利用します。** 修正後の動作確認に使う場合は、必ず実行の`head_sha`を確認してください。現行のGitHub連携では失敗ジョブのrerun操作がありますが、workflow_dispatchを直接呼ぶツールの提供は確認できていません。Actionsの手動実行UIや認証済みGitHub CLIを使用する場合もmainを指定し、開始後にSHAを照合します。

## 失敗時の記録

解析失敗後にもfinalizerを実行し、その試行で確認できた失敗・部分取得・休場を公開します。成功していないデータや不一致の画像は正常扱いにしません。失敗したActionsジョブを緑色に変える設定は行っていません。

各試行の解析ログ、finalizerログ、status/JSON/Markdownを`fx-attempt-<run_id>-<attempt>`という診断artifactとして7日保存します。artifactは診断資料であり、最新相場が取得できた証明ではありません。全体キャンセルやrunner障害では、後続のfinalizer・artifact保存も完了できない場合があるため、Actions自体の実行状態と合わせて判定します。

## キャッシュと依存関係

- Node.js用依存はコミット済みの`package-lock.json`から`npm ci`で導入します。
- npm取得物と過去のGMO OHLCは別々のキャッシュです。OHLCキャッシュは`.cache/gmo/`で、schema prefixは`gmo-ohlc-v1`です。
- キャッシュした過去足の検証・有効期限・現在進行中の取得区間の再取得はデータ取得コードが行います。キャッシュ復元の成功だけで市場データの最新性を判定しません。
- GitHub公式actionsの取得元とバージョンを固定しています。checkout v7.0.1、setup-node v7.2.0、cache v6.1.0、upload-artifact v7.0.2の実コミットSHAを利用し、actions自体はNode.js 24で動作します。分析プログラムの実行環境はNode.js 22です。

## 調査記録

- 2026年11月24日・25日：旧Dukascopy配信へのHTTP403で取得に失敗し、当時の`if: success()`公開条件により失敗レポートも公開されませんでした。この旧経路は現在のGMOコイン公開FXデータ取得とは別です。
- 2026年11月30日：GMOへの403ではなく、週明けのまだ確定していない／休場中の足を期待した鮮度判定で一部が`stale`となりました。失敗・部分取得レポートの公開自体は成功しています。

関連する一次資料：

- [GitHub scheduleイベントの制約](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [checkout v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1)
- [setup-node v7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0)
- [cache v6.1.0](https://github.com/actions/cache/releases/tag/v6.1.0)
- [upload-artifact v7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2)
