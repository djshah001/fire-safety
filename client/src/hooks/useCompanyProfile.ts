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

export function syncCompanyBrowserTab(options: {
  companyName?: string | null;
  tradeName?: string | null;
  logoUrl?: string | null;
  pageTitle?: string;
}) {
  if (typeof document === "undefined") return;
  const brandLabel = options.tradeName?.trim() || options.companyName?.trim() || "";
  if (options.pageTitle) {
    document.title = brandLabel ? `${options.pageTitle} — ${brandLabel}` : options.pageTitle;
  } else if (brandLabel) {
    document.title = `${brandLabel} — ERP`;
  }

  const head = document.head;
  if (!head) return;
  let iconLink = head.querySelector?.('link[rel="icon"]') as HTMLLinkElement | null;
  if (options.logoUrl) {
    if (!iconLink) {
      iconLink = document.createElement("link");
      iconLink.rel = "icon";
      head.appendChild(iconLink);
    }
    iconLink.type = "image/webp";
    iconLink.href = options.logoUrl;
  } else if (iconLink) {
    iconLink.remove();
  }
}

export function useCompanyProfile(explicitUserId?: string | null, pageTitle?: string) {
  const resolvedUserId = useReactiveCurrentUserId(explicitUserId);
  const query = useQuery(platformBootstrapQuery(resolvedUserId));
  const data = query.data;
  const logoUrl = data?.logoUrl ?? (data?.hasLogo ? "/api/v1/platform/logo" : null);

  React.useEffect(() => {
    if (!data) return;
    syncCompanyBrowserTab({
      companyName: data.companyName,
      tradeName: data.tradeName,
      logoUrl,
      pageTitle,
    });
  }, [data, logoUrl, pageTitle]);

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
    logoUrl,
    csrfCookieName: data?.csrfCookieName ?? "fs_csrf",
    enabledModules: data?.enabledModules,
    capabilities: data?.capabilities,
    isModuleEnabled,
  };
}
