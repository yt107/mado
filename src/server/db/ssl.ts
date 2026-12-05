import { supabaseCa } from "./supabase-ca";

// DB につなぐときの暗号化と、相手の確かめ方。
// Supabase には、Supabase の証明書で、つないだ相手が本物の Supabase かを確かめてつなぐ（verify-full）。
// 自分の PC の Postgres（E2E テスト用）だけは、証明書がないので、確かめずにつなぐ

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// 接続先が、自分の PC の Postgres か。
// URL がない（ビルドのときや、DB を使わない単体テスト）か、読み取れないときは、自分の PC ではないとみなす
// （確かめてつなぐほうに倒す。読み込んだだけで止まらないように、ここでは例外を出さない）
export function isLocalDatabase(url: string | undefined) {
  if (!url || !URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  // postgres（DB につなぐパッケージ）は、URL の後ろの ?host= を、URL のホストより先に使う。
  // 本当の接続先がわからないので、自分の PC ではないとみなす
  if (parsed.searchParams.has("host")) {
    return false;
  }
  return LOCAL_HOSTS.has(parsed.hostname);
}

export function sslFor(url: string | undefined) {
  return isLocalDatabase(url) ? false : { ca: supabaseCa };
}
