"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { api } from "@/lib/api-client";

// サーバーに届くことを確かめてから、画面を読み直す。
// router.refresh() は、通信に失敗すると、ページごと開き直す（Next.js の動き）。通信できないときに呼ぶと、
// ボードが消えて、ブラウザのエラー画面になる。確かめてだめなら、今の画面を出したままにする
export function useSafeRefresh() {
  const router = useRouter();
  return useCallback(async () => {
    try {
      // ログインも DB も要る API で確かめる。ログインが切れていたら（401）、読み直してログインの画面に移る
      const res = await api.me.$get();
      if (res.status >= 500) return;
    } catch {
      return;
    }
    router.refresh();
  }, [router]);
}
