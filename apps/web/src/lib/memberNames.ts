/** For name warnings and labels only. Identity and money always use the member ID. */
export function memberNameKey(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export interface MemberChoice {
  id: string;
  name: string;
}

/** Reuse the settlement suffix so a name always points to the same person
 * across reordered lists. Never write the label back to a user record. */
export function memberChoices(
  members: readonly { id: string; display_name: string }[]
): MemberChoice[] {
  const counts = new Map<string, number>();
  for (const member of members) {
    const key = memberNameKey(member.display_name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return members.map(({ id, display_name: name }) => ({
    id,
    name: id && counts.get(memberNameKey(name))! > 1 ? `${name} (${id.slice(-6)})` : name,
  }));
}
