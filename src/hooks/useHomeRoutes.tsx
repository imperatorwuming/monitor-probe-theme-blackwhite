import { createContext, Fragment, lazy, Suspense, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./useAuth";
import { useObservatoryEnabled } from "./usePublicConfig";
import { useThemeSettings } from "./useThemeSettings";
import { getHomeRoutes, type HomeRoutes } from "@/services/homeRoutes";
import type { HomeSpeeds } from "@/services/homeSpeeds";
import { CardChecksBoundary } from "./cardCheckContext";
const CardChecksController = lazy(() => import("./CardChecksController"));
interface HomeRoutesState { data?: HomeRoutes; speeds?: HomeSpeeds; isPending: boolean; isError: boolean; displayTimeZone: string; enabled: boolean }
const Context = createContext<HomeRoutesState>({ isPending: false, isError: false, displayTimeZone: "system", enabled: false });
export function HomeRoutesProvider({ children }: { children: ReactNode }) {
  const { data: me } = useAuth();
  const enabled = useObservatoryEnabled();
  const admin = me?.logged_in === true;
  const routes = useQuery({ enabled, queryKey: ["home-carrier-routes", admin], queryFn: ({ signal }) => getHomeRoutes({ signal }, admin), staleTime: 60_000, retry: false, refetchOnWindowFocus: false, refetchInterval: query => query.state.data?.available ? 60_000 : false });
  const { data: speeds } = useQuery({ enabled, queryKey: ["home-carrier-speeds", admin], queryFn: async ({ signal }) => (await import("@/services/homeSpeeds")).getHomeSpeeds({ signal }, admin), staleTime: 60_000, retry: false, refetchOnWindowFocus: false, refetchInterval: query => query.state.data?.backfillPending ? 5000 : query.state.data?.available ? 60_000 : false });
  const { displayTimeZone } = useThemeSettings();
  const { data, isError } = routes;
  const isPending = enabled && routes.isPending;
  const value = useMemo(() => ({ data: enabled ? data : undefined, speeds: enabled ? speeds : undefined, isPending, isError: enabled && isError, displayTimeZone, enabled }), [data, speeds, isPending, isError, displayTimeZone, enabled]);
  return <Context.Provider value={value}><CardChecksBoundary>
    {enabled && admin && (data?.quickCheck || speeds?.quickCheck) && <Suspense fallback={null}><CardChecksController /></Suspense>}
    <Fragment key="cards">{children}</Fragment>
  </CardChecksBoundary></Context.Provider>;
}
export function useHomeRoutes() { return useContext(Context); }
export function useHomeSpeeds() {
  const { speeds: data, displayTimeZone } = useHomeRoutes();
  return { data, displayTimeZone };
}
