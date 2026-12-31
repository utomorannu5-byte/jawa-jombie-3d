import '@fontsource/pirata-one';
import '@fontsource/special-elite';
import '@fontsource/oswald';
import './theme.css';

/** Layar pembuka, menu utama bertab, dan tata letak HUD bergaya FPS. */
export function installMenu(root: HTMLElement): () => void {
  const $ = (s: string): HTMLElement => root.querySelector<HTMLElement>(s)!;
  const make = (tag: string, cls: string, html: string): HTMLElement => {
    const el = document.createElement(tag);
    el.className = cls;
    el.innerHTML = html;
    return el;
  };

  // HUD: kondisi (detak jantung) di kiri bawah, tujuan di tengah atas.
  const vital = make('div', 'vital', '<span class="state"></span><svg viewBox="0 0 200 40" preserveAspectRatio="none"><polyline points="0,20 50,20 62,8 74,34 86,2 98,20 140,20 152,14 164,20 200,20"/></svg>');
  vital.append($('[data-role=hp]').parentElement!, $('.hp-bar'));
  $('[data-role=ammo]').parentElement!.classList.add('ammo-row');
  const objective = $('[data-role=objective]');
  root.insertBefore(vital, $('[data-role=overlay]'));
  root.insertBefore(objective, $('[data-role=overlay]'));
  const observer = new MutationObserver(() => {
    objective.classList.remove('show');
    void objective.offsetWidth;
    objective.classList.add('show');
  });
  observer.observe(objective, { childList: true, characterData: true, subtree: true });
  objective.classList.add('show');

  // Menu utama.
  const card = $('.overlay-card');
  const cta = $('[data-role=cta]');
  cta.tabIndex = 0;
  cta.setAttribute('role', 'button');
  const difficulty = $('[data-role=set-difficulty]').parentElement!;
  const nav = make('div', 'nav', '');
  const button = (label: string, action: () => void): void => {
    const b = make('button', 'menu-btn', label);
    b.setAttribute('type', 'button');
    b.addEventListener('click', action);
    nav.append(b);
  };
  const tab = (name: string): void => {
    card.dataset.tab = card.dataset.tab === name ? '' : name;
  };
  button('Pengaturan', () => tab('settings'));
  button('Cara Bermain', () => tab('help'));
  button('Papan Skor', () => tab('leaderboard'));
  const title = make('div', 'screen', '<h1>JAWA JOMBIE</h1><p>Gua Belanda Bojong Kenyot</p><p>by uTomoGimbot</p><p class="press">Klik untuk memulai</p>');
  button('Menu Utama', () => title.classList.remove('gone'));
  cta.after(difficulty, nav);

  const splash = make('div', 'screen', '<p>uTomoGimbot</p><p>mempersembahkan</p>');
  root.append(title, splash);
  const timer = window.setTimeout(() => splash.classList.add('gone'), 2600);
  splash.addEventListener('click', () => splash.classList.add('gone'));
  title.addEventListener('click', () => title.classList.add('gone'));

  // Hanya tombol yang memulai permainan, bukan klik di sembarang tempat.
  const guard = (e: Event): void => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-role=overlay]') && !t.closest('[data-role=cta],button,label,input,select')) e.stopPropagation();
  };
  root.addEventListener('click', guard, true);
  cta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') cta.click();
  });

  return () => {
    window.clearTimeout(timer);
    observer.disconnect();
    root.removeEventListener('click', guard, true);
  };
}
