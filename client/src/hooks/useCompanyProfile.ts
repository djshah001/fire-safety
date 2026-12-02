import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { currentUserQuery, type CurrentUser } from "@/api/auth";
import { platformBootstrapQuery, type ModuleKey } from "@/api/platform";

function useReactiveCurrentUserId(explicitUserId?: string | null) {
  const queryClient = useQueryClient();

  return React.useSyncExternalStore(
    (onStoreChange) =>
      queryClient.getQueryCache().subscribe(() => {
        onStoreChange();
      }),
    () => {
      if (explicitUserId !== undefined) return explicitUserId;
      return (
        queryClient.getQueryData<CurrentUser>(currentUserQuery.queryKey)?.id ??
        null
      );
    },
    () => explicitUserId ?? null,
  );
}

export function useCompanyProfile(explicitUserId?: string | null) {
  const resolvedUserId = useReactiveCurrentUserId(explicitUserId);
  const query = useQuery(platformBootstrapQuery(resolvedUserId));
  const data = query.data;

  const isModuleEnabled = React.useCallback(
    (moduleKey: ModuleKey) => {
      if (!data?.enabledModules) return true;
      return Boolean(data.enabledModules[moduleKey]);
    },
    [data?.enabledModules],
  );

  return {
    query,
    isLoading: query.isPending,
    isLoaded: Boolean(data),
    profileKey: data?.profileKey ?? null,
    themeKey: data?.themeKey ?? null,
    companyName: data?.companyName ?? "",
    tradeName: data?.tradeName ?? "",
    tagline: data?.tagline ?? null,
    hasLogo: data?.hasLogo ?? false,
    csrfCookieName: data?.csrfCookieName ?? "fs_csrf",
    enabledModules: data?.enabledModules,
    capabilities: data?.capabilities,
    isModuleEnabled,
  };
}
