/**
 * The head of Today, drawn for this kind of business: a small mark naming its
 * vertical, the business's name and the date, and the vertical's picture. The
 * figures that follow (the vertical's own pane) are the page's live figures;
 * this is only the head, so it holds no number of its own.
 */
import VerticalScene from './VerticalScene';

/**
 * @param {object} props
 * @param {{key: string, label: string}|null} props.vertical  from verticalOf(), or null for services and general
 * @param {string} props.title
 * @param {string} props.lede
 */
export default function VerticalHero({ vertical, title, lede }) {
  return (
    <header className="td-head vh" data-testid="vertical-hero" data-vertical={vertical?.key || 'none'}>
      <div className="vh__text">
        {vertical ? <span className="vh__kicker" data-testid="vh-kicker"><i aria-hidden />{vertical.label}</span> : null}
        <h1 className="td-title">{title}</h1>
        <p className="td-lede">{lede}</p>
      </div>
      {vertical ? <div className="vh__art"><VerticalScene vertical={vertical.key} /></div> : null}
    </header>
  );
}
