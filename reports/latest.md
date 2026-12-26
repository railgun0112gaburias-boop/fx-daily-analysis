# FX 5時間足 データ確認

生成日時（UTC）：2026-12-26T00:08:05.525Z ／ 実行状態：**failed**
取得元：GMO Coin Forex Public API (BID OHLC + reference BID/ASK)。
GMOコインの公開参照価格です。ZAR/JPYはみんなのFX、USD/JPYはGMOクリック証券の分析対象ですが、実口座の配信・スプレッドではありません。確定足による指標と形成中の足・取得時点Bid/Askを分離しています。
口座情報は未連携です。売買量・口座残高・建玉・証拠金維持率・強制ロスカット水準は取得していません。
時間足境界：15分足=UTC 00/15/30/45 minutes ／ 1時間足=UTC hour ／ 4時間足=UTC 00/04/08/12/16/20 ／ 日足=UTC 00:00 (aggregated from native 4-hour candles) ／ 週足=Monday 00:00 UTC (aggregated from UTC daily candles)。取引業者のチャートとは一致しない場合があります。
確定足の判定基準（UTC）：2026-12-26T00:08:05.525Z
画像は生成時点のスナップショットです。現在値へ連続追従しません。読取時刻で鮮度を再確認してください。
[GitHub Actions実行記録](https://github.com/railgun0112gaburias-boop/fx-daily-analysis/actions/runs/51868622944)

**未更新／判定不可の時間足があります。取得できなかった足・旧チャートを現在の発注根拠として利用しないでください。**

## ZAR/JPY（みんなのFX）

参照レート：未更新／判定不可（未更新/判定不可（配信通貨ペアの不一致または未取得））。

4時間足チャート：未生成／未更新。旧画像は掲載していません。

| 足 | 状態・最新確定UTC | 終値 | 確定スイングのダウ | RSI14 | MACD / Signal / Hist |
|---|---|---|---|---|---|
| 15分足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=15min&date=20261211): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 1時間足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=1hour&date=20261204): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 4時間足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 日足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 週足 | 未更新／判定不可：daily candles were not retrieved | — | — | — | — |


- 取得・生成エラー：m15: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=15min&date=20261211): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：h1: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=1hour&date=20261204): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：h4: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：d1: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=ZAR_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：w1: daily candles missing
- 取得・生成エラー：ticker: 未更新/判定不可（配信通貨ペアの不一致または未取得）
- 取得・生成エラー：ticker fetch: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/ticker): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]

分析水準はBid。ロング新規とショート決済はAsk、ショート新規とロング決済はBidです。ショート解除のBid観察水準を、そのままAskの決済注文値として流用しません。
実口座の入口・損切り・利確のBid/Ask未取得。Bidだけの値幅比を実約定RRとして扱いません。
形成中・確定待ちの足は指標計算に含めていません。

## USD/JPY（GMOクリック証券）

参照レート：未更新／判定不可（未更新/判定不可（配信通貨ペアの不一致または未取得））。

4時間足チャート：未生成／未更新。旧画像は掲載していません。

| 足 | 状態・最新確定UTC | 終値 | 確定スイングのダウ | RSI14 | MACD / Signal / Hist |
|---|---|---|---|---|---|
| 15分足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=15min&date=20261211): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 1時間足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=1hour&date=20261204): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 4時間足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 日足 | 未更新／判定不可：GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}] | — | — | — | — |
| 週足 | 未更新／判定不可：daily candles were not retrieved | — | — | — | — |


- 取得・生成エラー：m15: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=15min&date=20261211): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：h1: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=1hour&date=20261204): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：h4: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：d1: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/klines?symbol=USD_JPY&priceType=BID&interval=4hour&date=2026): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]
- 取得・生成エラー：w1: daily candles missing
- 取得・生成エラー：ticker: 未更新/判定不可（配信通貨ペアの不一致または未取得）
- 取得・生成エラー：ticker fetch: GMO Coin API status 5 (https://forex-api.coin.z.com/public/v1/ticker): [{"message_code":"ERR-5201","message_string":"MAINTENANCE. Please wait for a while"}]

分析水準はBid。ロング新規とショート決済はAsk、ショート新規とロング決済はBidです。ショート解除のBid観察水準を、そのままAskの決済注文値として流用しません。
実口座の入口・損切り・利確のBid/Ask未取得。Bidだけの値幅比を実約定RRとして扱いません。
形成中・確定待ちの足は指標計算に含めていません。

チャートの観察点は条件未確認の候補です。実際の各業者のBid/Ask・スプレッドと新しい確定足を確認してください。
