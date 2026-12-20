import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { Img } from './nodes';

const HAS_POPOVER = 'popover' in HTMLElement.prototype;
const REPO_URL = 'https://github.com/purplecofe/poe-crafting-blueprint';

/** Site-level bar: what is being made, and sharing or resetting it. Canvas controls stay in `#bar`. */
export function TopBar({ item, link, narrow, canUndo, onItem, onReset, onUndo }: {
  item: { readonly name: string; readonly iconPath: string; readonly status: string } | null;
  /** Full URL of the current plan. */
  link: string;
  narrow: boolean;
  canUndo: boolean;
  onItem: () => void;
  onReset: () => void;
  onUndo: () => void;
}) {
  const help = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<{ link: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), copied.ok ? 2000 : 6000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied({ link, ok: true });
    } catch {
      // Clipboard access needs HTTPS and permission; the address bar always holds the same link.
      setCopied({ link, ok: false });
    }
  };
  const shown = copied?.link === link ? copied : null;

  const more = (
    <>
      {canUndo && !item ? (
        <button onClick={onUndo}>復原</button>
      ) : (
        <button disabled={!item} onClick={onReset}>重新開始</button>
      )}
      <button
        onClick={() => {
          if (HAS_POPOVER) menu.current?.hidePopover();
          help.current?.showModal();
        }}
      >
        說明
      </button>
    </>
  );

  return (
    <header id="top">
      <b className="site"><img src="/favicon.svg" alt="" /><span>流亡藍圖</span></b>
      {!narrow && item && (
        <button className="item" title="回到裝備" onClick={onItem}>
          <Img path={item.iconPath} />
          <span>{item.name}</span>
          {item.status && <small>{item.status}</small>}
        </button>
      )}
      <div className="acts">
        <button className="copy" disabled={!item} onClick={copy}>{shown?.ok ? '已複製' : '複製連結'}</button>
        {narrow && HAS_POPOVER ? (
          <>
            <button popoverTarget="top-menu">選單</button>
            <div id="top-menu" popover="auto" ref={menu}>{more}</div>
          </>
        ) : (
          more
        )}
      </div>
      <p role="status" className={shown && !shown.ok ? 'toast' : 'sr'}>
        {shown && (shown.ok ? '已複製連結' : '瀏覽器不允許複製，請直接複製網址列的網址。')}
      </p>
      <Help dialog={help} narrow={narrow} />
    </header>
  );
}

function Help({ dialog, narrow }: { dialog: RefObject<HTMLDialogElement | null>; narrow: boolean }) {
  // Safari has no `closedby`, so close on backdrop clicks by hand there.
  const backdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close();
  };
  return (
    <dialog id="help" ref={dialog} closedby="any" aria-labelledby="help-title" onClick={backdrop}>
      <form method="dialog">
        <h2 id="help-title">說明</h2>
        <button>關閉</button>
      </form>
      <h3>怎麼用</h3>
      <p>選裝備種類、底子和想要的詞綴，就會算出平均手數最少的做法。按「跟著做」可以照著遊戲裡的結果一步一步走。</p>
      {!narrow && <p>拖曳可以移動畫面，滾輪可以縮放。</p>}
      <h3>顏色</h3>
      <ul>
        <li><i className="act">黑色</i>要做的操作</li>
        <li><i className="good">綠色</i>好結果</li>
        <li><i className="plain">白色</i>沒進展</li>
        <li><i className="alt">橙色</i>變差</li>
        <li><i className="brick">紅色</i>換一個新底子重來</li>
      </ul>
      <h3>數字準不準</h3>
      <p>機率用社群估算的權重計算，不是官方數字。做法只求手數最少，沒有算通貨價格。</p>
      <p>這裡的流程僅供參考、提供做裝思路，不代表一定是百分之百正確或唯一正確的做裝流程。</p>
      <h3>保存和分享</h3>
      <p>你的選擇都存在網址裡。把連結加到書籤或傳給別人，打開就是同一份做法。</p>
      <h3>回報問題</h3>
      <p>詞綴翻譯、權重或做裝規則有錯，請到 <a href={`${REPO_URL}/issues`} target="_blank" rel="noreferrer">GitHub Issues</a> 回報，並附上「複製連結」的網址，方便重現同一份做法。</p>
      <p>原始碼在 <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>。</p>
    </dialog>
  );
}
