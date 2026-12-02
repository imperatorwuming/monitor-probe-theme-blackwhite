import { Lock } from "lucide-react";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useAuth } from "@/hooks/useAuth";
import { usesCupertinoLayout } from "@/utils/themeSettings";
import { Outlet } from "react-router-dom";
import { BackgroundLayer } from "./BackgroundLayer";
import { FloatingControls } from "./FloatingControls";
import { useSiteMetadata } from "@/hooks/useSiteMetadata";
import { lazy, Suspense } from "react";
import { usePreferences } from "@/hooks/usePreferences";
const AuroraStyle = lazy(() => import("@/components/aurora/AuroraStyle"));
const CupertinoShell = lazy(() => import("./CupertinoShell"));
const LuminousShell = lazy(() => import("./LuminousShell"));

export function AppShell() {
  useSiteMetadata();
  const { appearance } = usePreferences();
  const { data: config } = usePublicConfig();
  const { data: me, isPending } = useAuth();
  const privateGate = config?.private_site && !isPending && !me?.logged_in;
  return (
    <div className="app-shell relative flex min-h-screen flex-col">
      <BackgroundLayer />
      {appearance === "aurora" && <Suspense fallback={null}><AuroraStyle /></Suspense>}
      {appearance === "luminous" && <Suspense fallback={null}><LuminousShell /></Suspense>}
      {usesCupertinoLayout(appearance) && <Suspense fallback={null}><CupertinoShell /></Suspense>}
      <FloatingControls />
      {/* max-[720px]:pt-16 给右上角固定的浮动控件留出空间，避免窄屏下展开的控件行盖住首张卡片的头部 */}
      <main className="app-main flex-1 px-3 pb-8 pt-5 max-[720px]:pt-16 sm:px-5 md:px-6 lg:px-8 lg:pt-6">
        <div className="mx-auto w-full max-w-[1720px]">
          {privateGate ? <PrivateSiteGate /> : <Outlet />}
        </div>
      </main>
    </div>
  );
}


function PrivateSiteGate() {
  return (
    <section className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <Lock size={24} aria-hidden="true" />
      <h1 className="text-lg font-semibold">站点已设为私有</h1>
      <p>登录后即可查看节点数据。</p>
      <a href="/admin/" className="control-button px-4 py-2 text-sm">前往登录</a>
    </section>
  );
}
