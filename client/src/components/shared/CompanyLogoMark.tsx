import { useEffect, useState } from "react";
import { Flame } from "lucide-react";
import { cn } from "@/lib/utils";

function companyInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "FS";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
}

export function CompanyLogoMark({
  logoUrl,
  companyName,
  compact = false,
  size = "sm",
  variant = "sidebar",
  className,
}: {
  logoUrl?: string | null;
  companyName: string;
  compact?: boolean;
  size?: "sm" | "lg";
  variant?: "sidebar" | "login-dark" | "login-light";
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  const showImg = Boolean(logoUrl && !imgFailed);
  const altText = companyName || "Company Logo";

  if (!showImg) {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center rounded-xl",
          size === "lg" ? "size-11" : "size-9",
          variant === "login-dark"
            ? "bg-primary-foreground/15 text-primary-foreground"
            : "bg-primary text-primary-foreground shadow-xs",
          className,
        )}
      >
        <Flame size={size === "lg" ? 22 : 20} className={size === "sm" ? "size-5" : undefined} />
      </span>
    );
  }

  if (compact) {
    return (
      <span
        aria-label={altText}
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-xs font-bold tracking-tight text-primary-foreground shadow-xs",
          className,
        )}
      >
        {companyInitials(altText)}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md",
        variant === "login-dark"
          ? "bg-white px-2 py-1 shadow-xs"
          : "dark:bg-white dark:rounded-md dark:px-1.5 dark:py-0.5",
        className,
      )}
    >
      <img
        src={logoUrl!}
        alt={altText}
        onError={() => setImgFailed(true)}
        className={cn(
          "w-auto object-contain",
          size === "lg" ? "max-h-10" : "max-h-7",
        )}
      />
    </span>
  );
}
