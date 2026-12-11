export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function idFactory(prefix: string): (seed: string) => string {
  const used = new Set<string>();
  return (seed: string) => {
    let id = `${prefix}_${fnv1a(seed)}`;
    let attempt = 1;
    while (used.has(id)) {
      id = `${prefix}_${fnv1a(`${seed}#${attempt}`)}`;
      attempt += 1;
    }
    used.add(id);
    return id;
  };
}
