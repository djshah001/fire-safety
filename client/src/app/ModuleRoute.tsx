import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { ModuleKey } from "@/api/platform";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useCompanyProfile } from "@/hooks/useCompanyProfile";

export function ModuleRoute({
  module,
  children,
}: {
  module: ModuleKey | ModuleKey[];
  children: ReactNode;
}) {
  const { isModuleEnabled, isLoaded, tradeName } = useCompanyProfile();
  const requiredModules = Array.isArray(module) ? module : [module];

  if (isLoaded && requiredModules.some((key) => !isModuleEnabled(key))) {
    return (
      <main className="grid min-h-[60vh] place-items-center p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Module not enabled</CardTitle>
            <CardDescription>
              {tradeName
                ? `This module is not enabled for ${tradeName}.`
                : "This module is not enabled for this deployment."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild size="lg">
              <Link to="/">Return to overview</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  return <>{children}</>;
}
