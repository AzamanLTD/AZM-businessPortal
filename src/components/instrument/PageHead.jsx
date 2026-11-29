/**
 * The head of a page: its title, one line about it, and what can be done
 * from it. One per page, the same on every page.
 *
 * Above the title runs a short length of the page's own woven band, the same
 * pattern its tab and its spine carry on the desk.
 */
import { useLocation } from 'react-router-dom';
import { Weave } from '@/components/desk/Weave';
import { pageFor } from '@/components/desk/pages';

/**
 * @param {object} props
 * @param {import('react').ReactNode} props.title
 * @param {import('react').ReactNode} [props.lede]     one line: what the page is for
 * @param {import('react').ReactNode} [props.actions]  buttons, at the right
 * @param {import('react').ReactNode} [props.children] what sits under the head across its width (tabs, filters)
 * @param {string} [props.className]
 */
export function PageHead({ title, lede, actions, children, className = '' }) {
  const { pathname } = useLocation();
  const seed = pageFor(pathname)?.key || pathname;
  return (
    <header className={`i-page-head ${className}`} data-testid="page-head">
      <div className="i-page-head__text">
        <span className="i-page-head__thread" aria-hidden><Weave seed={seed} /></span>
        <h1 className="i-page-head__title">{title}</h1>
        {lede && <p className="i-page-head__lede">{lede}</p>}
      </div>
      {actions && <div className="i-page-head__actions">{actions}</div>}
      {children && <div className="i-page-head__below">{children}</div>}
    </header>
  );
}
