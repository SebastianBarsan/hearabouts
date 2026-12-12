import './style.css';

// Lists every Tatoeba contributor whose sentence is in the pool, linked to their profile.
const el = document.getElementById('authors')!;
fetch(`${import.meta.env.BASE_URL}data/script_pool.json`)
  .then((r) => r.json() as Promise<{ author: string }[]>)
  .then((pool) => {
    const names = [...new Set(pool.map((p) => p.author))].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
    el.replaceChildren(
      ...names.flatMap((n, i) => {
        const a = document.createElement('a');
        a.href = `https://tatoeba.org/en/user/profile/${encodeURIComponent(n)}`;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = n;
        return i ? [document.createTextNode(', '), a] : [a];
      }),
    );
  })
  .catch(() => (el.textContent = 'Could not load the contributor list.'));
