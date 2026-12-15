// A fixed alpine skyline. Each row uses the same ridge for its silhouette
// and the base of the trees, so it scales with the library banner.
function forest(
  start: number,
  end: number,
  ridge: (x: number) => number,
  size: number,
  shore = 205,
) {
  let seed = start + 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const points = [];
  for (let x = start; x <= end; x += 2) {
    const y = Math.round(ridge(x));
    const h = Math.round(size * (0.15 + random() ** 2 * 0.85));
    points.push(`L${x} ${y}l1 -${h} 1 ${h}`);
  }
  return `M${start} ${shore}` + points.join("") + `L${end} 205Z`;
}

const far = forest(
  402,
  1000,
  (x) => 146 + 10 * Math.sin(x / 43) + 3 * Math.sin(x / 17) - Math.max(0, x - 835) * 0.34,
  8,
);
const bank = forest(740, 1000, (x) => 162 - (x - 740) * 0.29 + 4 * Math.sin(x / 24), 18, 162);
const near = forest(815, 1000, (x) => 205 - (x - 815) * 0.55 + 6 * Math.sin(x / 19), 32);
const pines = [
  [863, 183, 44],
  [888, 164, 66],
  [900, 166, 48],
  [935, 142, 88],
  [962, 138, 61],
  [980, 128, 99],
  [997, 119, 72],
];

export function Landscape() {
  return (
    <div className="landscape" aria-hidden="true">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" fill="none">
        <defs>
          <linearGradient id="ridge" x2="0" y2="1">
            <stop stopColor="#9487db" />
            <stop offset="1" stopColor="#dbccf2" />
          </linearGradient>
          <linearGradient id="valley" x2="0" y2="1">
            <stop stopColor="#6757bb" />
            <stop offset="1" stopColor="#ad9ae7" />
          </linearGradient>
          <linearGradient id="lake" x2="0" y2="1">
            <stop stopColor="#e8dcff" />
            <stop offset="1" stopColor="#a8a0eb" />
          </linearGradient>
          <path
            id="fir"
            d="M0 0 -3 19 -1 17 -6 33 -3 31 -9 47 -5 45 -12 62 -6 58 -14 75 -8 71 -17 89 -2 84 -2 100 2 100 2 84 16 90 8 72 14 76 6 58 12 61 4 43 9 47 3 29 6 33 1 17 3 19Z"
          />
        </defs>
        <g fill="#fff7ee" opacity=".63">
          <path d="M430 48Q500 42 522 44Q548 35 589 43L649 46Z" />
          <path d="M734 74Q781 68 804 69Q828 62 845 68L906 70Z" />
          <path d="M841 23L890 18Q914 8 936 17L1000 16V23Z" opacity=".52" />
        </g>
        <path
          fill="#c7b6ec"
          d="M180 150L369 84 431 102 502 69 533 87 579 72 590 78 607 74 668 105 725 81 738 85 770 63 784 68 823 48 859 76 899 58 1000 94V200H180Z"
        />
        <path
          fill="#f5e6f4"
          opacity=".7"
          d="M738 85L770 63 784 68 823 48 844 64 826 57 819 63 816 59 792 75 783 73 772 68Z"
        />
        <path
          fill="url(#ridge)"
          d="M210 139L390 83 448 95 499 82 573 118 598 110 624 117 683 100 692 105 744 92 759 97 814 80 837 82 883 49 893 51 938 24 960 33 974 28 1000 42V201H210Z"
        />
        <path
          fill="#d6c8f6"
          d="M830 86L883 49 893 51 938 24 935 34 943 37 931 40 920 55 923 44 900 65 911 49 890 61 884 56Z"
        />
        <path
          fill="#998bda"
          d="M380 112Q431 92 498 118L569 128 628 122 667 133 755 106 776 112 839 95 947 66 1000 34V200H380Z"
        />
        <path fill="url(#valley)" d={far} />
        <path fill="url(#lake)" d="M300 156H1000V200H300Z" />
        <path
          fill="#fff1ed"
          opacity=".78"
          d="M661 157H765L724 159 762 162 705 163 743 165 671 166 711 164 665 162 699 160Z M679 169H749L697 171Z M664 175H718L695 177Z M691 180H738L705 182Z"
        />
        <path fill="#796ac2" d="M125 123Q375 98 512 137Q570 153 626 158L570 160 602 164H260Z" />
        <path fill="#6656b3" d={bank} />
        <path fill="#6656b3" d="M731 161L785 153 950 132V200H847L784 181 825 175 813 166Z" />
        <path
          fill="#6252ad"
          d="M195 136Q382 123 544 164L581 172 535 177Q583 186 622 188L604 191 656 200H195Z"
        />
        <path fill="#3c347f" d={near} />
        <g fill="#342e73">
          {pines.map(([x, y, h]) => (
            <use key={x} href="#fir" transform={`translate(${x} ${y - h}) scale(${h / 100})`} />
          ))}
          <path d="M777 201L872 172 903 167 924 151 972 139 1000 107V201Z" />
        </g>
        <g stroke="#5d5196" strokeWidth="1.65" strokeLinecap="round">
          <path d="M589 32q6 -1 10 4q3 -6 10 -7M620 43q5 0 8 3q2 -5 7 -5M630 20q5 0 7 3q1 -4 6 -5" />
        </g>
      </svg>
    </div>
  );
}
