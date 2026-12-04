// サーバーのログ。Cloud Run は、1行の JSON で書いたログの severity と message を読み取り、
// Cloud Logging で重さごとに絞り込めるようにする。URL（iCal の非公開の部分など）や個人の情報は書かない

type LogFields = Record<string, string | number | boolean | null>;

export function logWarning(message: string, fields: LogFields = {}) {
  console.warn(JSON.stringify({ severity: "WARNING", message, ...fields }));
}
