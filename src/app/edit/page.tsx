import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { getMyBoard } from "@/lib/board/data";
import { verifySession } from "@/lib/session";

import { Editor } from "./editor";

export const metadata: Metadata = {
  title: "編集モード",
};

// 編集モード（ウィジェットを置く・動かす・外す、設定を変える）
export default function EditPage({ searchParams }: PageProps<"/edit">) {
  return (
    // ログイン状態とボードはリクエストごとに読むので、Suspense の中に置く
    <Suspense
      fallback={
        <p className="grid min-h-dvh place-items-center text-ink-3">
          読み込み中…
        </p>
      }
    >
      <Edit searchParams={searchParams} />
    </Suspense>
  );
}

async function Edit({
  searchParams,
}: {
  searchParams: PageProps<"/edit">["searchParams"];
}) {
  // ログインしていなければログインの画面へ、ボードがまだなければテンプレートの選択へ移す
  const user = await verifySession();
  const board = await getMyBoard(user.id);
  if (!board) {
    redirect("/setup");
  }
  const params = await searchParams;
  const initialPanel = params.panel === "calendar" ? "calendar" : null;
  const calendarLinkError =
    typeof params.error === "string" && params.error !== ""
      ? params.error
      : null;
  const calendarLinked =
    initialPanel === "calendar" &&
    params.linked === "google" &&
    calendarLinkError === null;
  return (
    <Editor
      board={board}
      user={{ id: user.id, name: user.name, email: user.email }}
      initialPanel={initialPanel}
      calendarLinked={calendarLinked}
      calendarLinkError={calendarLinkError}
    />
  );
}
