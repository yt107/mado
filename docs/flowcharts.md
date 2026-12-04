# 機能ごとの処理の流れ（Mado）

図1 で、Mado を開いてから閉じるまでの全体の流れを示す。図2 から先は、分かれ道のある機能について、開始から終了までの流れを1つずつ詳しく示す。図1 の中の「図2」などは、その部分を詳しく示した図を指す。

図の記号は、角の丸い四角が開始・終了、四角が処理、ひし形が判断（Yes／No などで分かれる）。見出しのカッコ内は、設計書の「03機能一覧表」の No。

## 図1 全体の流れ

```mermaid
---
title: 図1 全体の流れ
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> open["Madoを開く"]
  open --> loggedIn{"ログイン<br/>しているか"}
  loggedIn -->|No| login["ログイン・会員登録（図2）"]
  loggedIn -->|Yes| hasBoard{"ボードがあるか"}
  login --> hasBoard
  hasBoard -->|No| setup["初期設定（図3）"]
  hasBoard -->|Yes| display["表示モードで、<br/>ボードを画面いっぱいに出す<br/>（カレンダーの予定：図10）"]
  setup --> display
  display --> toEdit{"「編集に戻る」を<br/>押したか"}
  toEdit -->|No| keep["そのまま表示を続ける"]
  toEdit -->|Yes| edit["編集モードを開く<br/>（メモの下書きを戻す：図6）"]
  edit --> work["ウィジェットを置き（図4）、設定する<br/>（メモ：図5、カレンダー：図7、ニュース：図8）"]
  work --> next{"次に何をするか"}
  next -->|表示モードへ| display
  next -->|ログアウト| logout["ログアウトし、この端末の<br/>メモの下書きとカレンダーの予定を消す"]
  next -->|退会| withdraw["マイページで退会する（図9）"]
  keep --> finish("終了")
  logout --> finish
  withdraw --> finish
```

## 図2 ログイン・会員登録（No 1〜5）

```mermaid
---
title: 図2 ログイン・会員登録
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> open["ログインの画面を開く"]
  open --> inApp{"アプリ内の<br/>ブラウザか"}
  inApp -->|Yes| guide["「Googleで続行」を押せなくし、<br/>ChromeやSafariで開くよう案内する"]
  inApp -->|No| press["「Googleで続行」を押す<br/>（押すと利用規約に同意したとみなす）"]
  press --> google{"Googleで<br/>ログインできたか"}
  google -->|No| error["ログインの画面に戻り、<br/>エラーメッセージを表示する"]
  google -->|Yes| known{"登録済みの<br/>アカウントか"}
  known -->|No| signup["会員登録する<br/>（同意した日時を記録する）"]
  known -->|Yes| board{"ボードがあるか"}
  signup --> board
  board -->|No| setup["初期設定（テンプレートの選択）へ進む"]
  board -->|Yes| display["表示モードを開く"]
  guide --> finish("終了")
  error --> finish
  setup --> finish
  display --> finish
```

## 図3 初期設定（No 7、8）

```mermaid
---
title: 図3 初期設定
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> has{"ボードが<br/>もうあるか"}
  has -->|Yes| display["表示モードを開く"]
  has -->|No| pick["テンプレートを選ぶ"]
  pick --> skip{"スキップしたか"}
  skip -->|Yes| blank["白紙のボードを作る"]
  skip -->|No| weather{"テンプレートに<br/>天気があるか"}
  weather -->|No| make["選んだテンプレートで<br/>ボードを作る"]
  weather -->|Yes| region["天気の地域を選ぶ<br/>（初期値は東京都。スキップしたら東京都）"]
  region --> makeWithRegion["選んだテンプレートと地域で<br/>ボードを作る"]
  blank --> created{"ボードを<br/>作れたか"}
  make --> created
  makeWithRegion --> created
  created -->|No| error["エラーメッセージを表示する"]
  created -->|Yes| display
  display --> finish("終了")
  error --> finish
```

## 図4 ウィジェットの配置（No 9、10）

```mermaid
---
title: 図4 ウィジェットの配置
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> drag["一覧のウィジェットを、<br/>ボードのマスへドラッグする"]
  drag --> fits{"グリッドに収まり、<br/>ほかと重ならないか"}
  fits -->|No| cannot["「ここには置けません」と表示する"]
  fits -->|Yes| drop["ドロップして保存する"]
  drop --> same{"同じ種類が<br/>ボードにあるか"}
  same -->|Yes| placeOnly["この表示先の配置だけ作る<br/>（前の中身と設定のまま戻る）"]
  same -->|No| create["ウィジェットを新しく作り、<br/>配置を作る"]
  placeOnly --> show["ボードに表示する"]
  create --> show
  cannot --> finish("終了")
  show --> finish
```

## 図5 メモの保存（No 21）

```mermaid
---
title: 図5 メモの保存
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> type["メモの本文を打つ"]
  type --> keep["打った本文を、この端末に<br/>下書きとして残す"]
  keep --> save["打ち終わるのを少し待って、<br/>サーバーに保存する"]
  save --> saved{"保存できたか"}
  saved -->|Yes| discard["下書きを消す"]
  saved -->|No| offline{"通信できない<br/>ためか"}
  offline -->|Yes| wait["「通信できません。つながったら保存します」<br/>と表示し、つながるまで待つ"]
  wait --> save
  offline -->|No| failed["「保存できませんでした」と表示し、<br/>下書きは残す"]
  discard --> finish("終了")
  failed --> finish
```

## 図6 メモの下書きを戻す（No 21）

```mermaid
---
title: 図6 メモの下書きを戻す
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> open["編集モードを開く"]
  open --> has{"メモの下書きが<br/>残っているか"}
  has -->|No| finish("終了")
  has -->|Yes| same{"下書きと保存済みの<br/>本文が同じか"}
  same -->|Yes| discard["下書きを消す"]
  same -->|No| changed{"ほかの端末で<br/>メモが変わったか"}
  changed -->|No| restore["下書きを画面に戻して保存する"]
  changed -->|Yes| ask["「メモの内容を選んでください」<br/>を表示する"]
  ask --> choice{"どれを選んだか"}
  choice -->|この端末の内容| restore
  choice -->|保存されている内容| discard
  choice -->|あとで決める| later["下書きを残す<br/>（次に開いたときに、もう一度聞く）"]
  discard --> finish
  restore --> finish
  later --> finish
```

## 図7 カレンダーの登録（No 19）

```mermaid
---
title: 図7 カレンダーの登録
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> input["iCalのURLを貼り付けて、<br/>「追加」を押す"]
  input --> read{"URLを読めて、<br/>iCalの形か"}
  read -->|No| readError["エラーメッセージを表示する"]
  read -->|Yes| count{"登録が<br/>10個未満か"}
  count -->|No| tooMany["「カレンダーは10個までです」<br/>と表示する"]
  count -->|Yes| save["URLを暗号化して登録する<br/>（名前はiCalから、色は空いている色）"]
  save --> show["予定をボードに表示する"]
  readError --> finish("終了")
  tooMany --> finish
  show --> finish
```

## 図8 ニュースのフィード登録（No 23）

```mermaid
---
title: 図8 ニュースのフィード登録
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> input["URLを入力して「追加」を押す<br/>（よく使うフィードはボタンで追加）"]
  input --> read{"URLを読めたか"}
  read -->|No| readError["エラーメッセージを表示する"]
  read -->|Yes| isFeed{"RSS・Atomの<br/>フィードか"}
  isFeed -->|No| link{"ページに<br/>フィードのリンクがあるか"}
  link -->|No| notFound["「RSS・Atomのフィードが<br/>見つかりませんでした」と表示する"]
  link -->|Yes| readLink["リンク先のフィードを読む"]
  isFeed -->|Yes| duplicate{"同じフィードが<br/>登録済みか"}
  readLink --> duplicate
  duplicate -->|Yes| already["「このフィードは、もう登録しています」<br/>と表示する"]
  duplicate -->|No| count{"登録が<br/>10個未満か"}
  count -->|No| tooMany["「フィードは10個までです」<br/>と表示する"]
  count -->|Yes| save["いちばん下に、<br/>表示する状態で登録する"]
  save --> show["記事をボードに表示する"]
  readError --> finish("終了")
  notFound --> finish
  already --> finish
  tooMany --> finish
  show --> finish
```

## 図9 退会（No 32）

```mermaid
---
title: 図9 退会
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> press["マイページで「退会する」を押す"]
  press --> dialog["確認のダイアログに、<br/>削除されるデータの件数を表示する"]
  dialog --> agree{"同意にチェックして<br/>続けたか"}
  agree -->|No| cancel["退会しない"]
  agree -->|Yes| google["「本人確認して退会する」を押し、<br/>Googleで再ログインする"]
  google --> signedIn{"再ログイン<br/>できたか"}
  signedIn -->|No| back["マイページに戻り、<br/>エラーメッセージを表示する"]
  signedIn -->|Yes| sameAccount{"手続きを始めたのと<br/>同じアカウントか"}
  sameAccount -->|No| notDone["「退会していません」と表示する"]
  sameAccount -->|Yes| inTime{"再ログインから<br/>10分以内か"}
  inTime -->|No| notDone
  inTime -->|Yes| delete["アカウントとすべてのデータを削除し、<br/>この端末のメモの下書きと<br/>カレンダーの予定も消す"]
  delete --> bye["「退会しました」を表示する"]
  cancel --> finish("終了")
  back --> finish
  notDone --> finish
  bye --> finish
```

## 図10 カレンダーの予定の表示（No 19、24）

```mermaid
---
title: 図10 カレンダーの予定の表示
config:
  theme: base
  themeVariables:
    primaryColor: "#ffffff"
    primaryBorderColor: "#333333"
    primaryTextColor: "#111111"
    lineColor: "#333333"
    edgeLabelBackground: "#ffffff"
  flowchart:
    wrappingWidth: 400
    rankSpacing: 40
---
flowchart TD
  start("開始") --> time["カレンダーごとに、予定を読む<br/>（ボードを開いたときと、更新間隔ごと）"]
  time --> waiting{"「多すぎる」と断られて、<br/>待っているあいだか"}
  waiting -->|No| read["iCalのURLを読む"]
  read --> ok{"読めたか"}
  ok -->|Yes| show["予定を表示し、この端末に残す<br/>（前回の予定と入れ替える）"]
  ok -->|No| limited{"「多すぎる」と<br/>断られたか"}
  limited -->|Yes| setWait["次に読みに行く日時を決める<br/>（30分、1時間、2時間と延ばす）"]
  limited -->|No| cached{"この端末に、<br/>前回の予定が残っているか"}
  setWait --> cached
  waiting -->|Yes| cached
  cached -->|Yes| stale["前回の予定を表示し、<br/>「更新に失敗・12/3 9:40 時点」と添える"]
  cached -->|No| error["「予定を読み込めませんでした」<br/>と表示する"]
  show --> finish("終了")
  stale --> finish
  error --> finish
```
