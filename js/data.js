// Shared by the offline builder and browser. Hash exact UTF-16 names, never normalized names.
export function nameHash(name) {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function encodeNames(names) {
  let previous = '';
  return names.map(name => {
    let prefix = 0;
    while (prefix < name.length && prefix < previous.length && name[prefix] === previous[prefix]) prefix++;
    const row = [prefix, name.slice(prefix)];
    previous = name;
    return row;
  });
}

export function decodeNames(rows) {
  let previous = '';
  return rows.map(([prefix, suffix]) => (previous = previous.slice(0, prefix) + suffix));
}

// Failed requests are evicted so a retry can work; simultaneous lookups share one request.
export function createDataStore(fetchJSON = async path => {
  const response = await fetch(new URL(`../data/${path}`, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error('자료 요청 실패');
  return response.json();
}) {
  const cache = new Map();
  const get = path => {
    if (!cache.has(path)) cache.set(path, Promise.resolve().then(() => fetchJSON(path)).catch(error => { cache.delete(path); throw error; }));
    return cache.get(path);
  };
  return {
    get,
    async names(manifest, branch, type) {
      const parts = manifest.branches[branch]?.nameFiles[type];
      if (!parts) return [];
      return (await Promise.all(parts.map(async file => decodeNames((await get(file.path)).names)))).flat();
    },
    async lookup(manifest, branch, selection) {
      const config = manifest.branches[branch];
      if (!config) return [];
      const bucket = nameHash(selection.name) % config.bucketCount;
      const chunk = await get(`eligibility/${branch}/${bucket}.json`);
      const setId = Object.hasOwn(chunk.details, selection.name) ? chunk.details[selection.name] : undefined;
      if (setId === undefined) return [];
      return chunk.detailSets[setId].flatMap(([pairId, typeId]) => {
        const [type, relation, grade, guidelineId] = chunk.detailTypes[typeId];
        if (type !== selection.type) return [];
        const [code, specialty] = config.specialties[pairId];
        return [{ branch, code, specialty, name: selection.name, type, relation, grade, guidelineId,
          guidelines: chunk.guidelines[guidelineId] ?? [] }];
      });
    },
    async specialtyNames(manifest, position) {
      const branch = position.군;
      const config = manifest.branches[branch];
      const pair = config?.specialties.findIndex(([code, name]) => code === position.특기코드 && name === position.특기명);
      if (pair === undefined || pair < 0) return [];
      const names = [];
      // Visit cached/public chunks in small batches, and scan each shared detail set only once.
      for (let first = 0; first < config.bucketCount; first += 4) {
        const size = Math.min(4, config.bucketCount - first);
        const chunks = await Promise.all(Array.from({ length: size }, (_, offset) => get(`eligibility/${branch}/${first + offset}.json`)));
        for (const chunk of chunks) {
          const typesBySet = chunk.detailSets.map(set => new Set(set.filter(([id]) => id === pair)
            .map(([, typeId]) => chunk.detailTypes[typeId][0])));
          for (const [name, setId] of Object.entries(chunk.details)) {
            for (const type of typesBySet[setId]) names.push({ type, name });
          }
        }
      }
      return names;
    }
  };
}
