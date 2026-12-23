/**
 * The Azaman three-tier mark (crown, middle, foundation), drawn as vectors.
 * The paths are the owner's own mark, the same three paths as the app's
 * assets/brand/azaman_mark.svg. The fill follows the text colour so it can sit
 * on any tone. Never rasterise it.
 */
export default function AzamanMark({ size = 24, title = 'Azaman', style, ...rest }) {
  return (
    <svg
      viewBox="224.4 214 575.2 556.2"
      width={size}
      height={size * (556.2 / 575.2)}
      role="img"
      aria-label={title}
      data-testid="azaman-mark"
      fill="currentColor"
      style={style}
      {...rest}
    >
      <path d="M512 214C520.8 214 527.6 218 534.2 225.8C561.8 258.6 601.8 304.2 622.2 339.6C631.6 355.6 619.6 364.2 606.2 357.8C573 342.6 540.8 330 512 330C483.2 330 451 342.6 417.8 357.8C404.4 364.2 392.4 355.6 401.8 339.6C422.2 304.2 462.2 258.6 489.8 225.8C496.4 218 503.2 214 512 214Z" />
      <path fillOpacity="0.96" d="M512 371.6C564 371.6 637.6 428.6 683.8 484.2C691.4 493.4 691.4 505 683.2 513C674.8 521 666.2 520.4 654.8 515C600.4 491.4 556 478.4 512 478.4C468 478.4 423.6 491.4 369.2 515C357.8 520.4 349.2 521 340.8 513C332.6 505 332.6 493.4 340.2 484.2C386.4 428.6 460 371.6 512 371.6Z" />
      <path fillOpacity="0.9" d="M512 530C596.2 530 685.8 568.2 747 626.6C755.4 634.6 759 645 764.8 659.6C773 680.2 784 707 792 730C799.6 751.8 780.2 770.2 759 759.6C667.6 704.2 590.8 670.8 512 670.8C433.2 670.8 356.4 704.2 265 759.6C243.8 770.2 224.4 751.8 232 730C240 707 251 680.2 259.2 659.6C265 645 268.6 634.6 277 626.6C338.2 568.2 427.8 530 512 530Z" />
    </svg>
  );
}
