"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Container } from "@/components/ui/Container";
import { EXPERIENCE_LEVELS, INTERESTS, USER_TYPE_LABEL } from "@/lib/auth/profile";
import type { Database } from "@/lib/supabase/database.types";
import { useAuth } from "../context";
import { Avatar } from "../ProfileFields";
import { PageSpinner, useQueryParam } from "./shared";

type PublicProfile = Database["public"]["Functions"]["get_public_profile"]["Returns"][number];

/** /profile/?u=<username>: only what the owner made public, through get_public_profile(). */
export function PublicProfilePage() {
  const { db, status } = useAuth();
  const u = useQueryParam("u");
  const [p, setP] = useState<PublicProfile | null | undefined>(undefined);

  useEffect(() => {
    if (!db || u === undefined || status === "loading") return;
    if (!u || !/^[a-z0-9_]{3,30}$/i.test(u)) {
      setP(null);
      return;
    }
    void db.rpc("get_public_profile", { p_username: u }).then(({ data }) => setP(data?.[0] ?? null));
  }, [db, u, status]);

  if (p === undefined) return <PageSpinner label="Loading profile" />;
  if (!p)
    return (
      <Container className="py-16 text-center" data-testid="profile-missing">
        <h1 className="text-2xl font-bold">Profile not available</h1>
        <p className="mt-2 text-muted-foreground">This profile doesn&apos;t exist or is private.</p>
      </Container>
    );
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ") || p.username;
  const interests = (Array.isArray(p.areas_of_interest) ? (p.areas_of_interest as string[]) : []).map((id) => INTERESTS.find((i) => i.id === id)?.label).filter(Boolean);
  const work = [p.job_title, p.company].filter(Boolean).join(" at ");
  return (
    <Container className="py-12" data-testid="public-profile">
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 text-center">
        <Avatar url={p.avatar_url} name={name ?? ""} size={96} />
        <div>
          <h1 className="text-2xl font-bold">{name}</h1>
          <p className="text-sm text-muted-foreground">@{p.username}</p>
        </div>
        <p className="text-sm">
          {[p.user_type ? USER_TYPE_LABEL[p.user_type] : null, EXPERIENCE_LEVELS.find((l) => l.id === p.experience_level)?.label].filter(Boolean).join(" · ")}
        </p>
        {(work || p.institution) && <p className="text-sm text-muted-foreground">{[work, p.institution].filter(Boolean).join(" · ")}</p>}
        {p.bio && <p className="max-w-prose text-sm">{p.bio}</p>}
        {interests.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1">
            {interests.map((i) => (
              <Badge key={i} variant="neutral">
                {i}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </Container>
  );
}
