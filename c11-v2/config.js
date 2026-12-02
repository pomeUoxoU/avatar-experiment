// 募集前に教員と確認し、説明を更新するたび consentVersion を変更する。
export const config = Object.freeze({
  version: "C11-web-2",
  consentVersion: "environment-collection-draft-1",
  // 承認後に研究用WorkerのHTTPSオリジンを設定する。空欄はローカル検証専用。
  apiBase: "https://avatar-c11-production.avatar-c11-staging-tools.workers.dev",
  codePattern: "^[A-Za-z0-9_-]{1,32}$",
  codeHint: "自動発行した研究用コードです。指定されたコードがある方は差し替えてください。氏名・学籍番号は入力しないでください。",
  consent: [
    "参加は任意です。各試行でアバターを観察し、表示された質問にお答えください。いつでも中断できます。",
    "研究用に回答、提示時間、画面の大きさ、端末・ブラウザの種類、中断の記録と環境についての回答を保存します。",
    "環境確認後に開始記録を、最後の回答を確定すると回答一式を研究用サーバーへ送信します。途中経過はこのブラウザに保存されます。氏名や連絡先は入力しないでください。"
  ]
});

