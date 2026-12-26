import { useState } from 'react';

/** Keep each input's local draft with its row in lists that only append or remove items. */
export function useRowKeys(length: number) {
  const [retained, setRetained] = useState<number[]>([]);
  const keys = retained.slice(0, length);
  while (keys.length < length) keys.push((keys.at(-1) ?? -1) + 1);

  function removeKey(index: number) {
    setRetained(keys.filter((_, position) => position !== index));
  }
  return { keys, removeKey };
}
