export const emptyCaption = {
  _: 'pageCaption' as const,
  text: {_: 'textEmpty' as const},
  credit: {_: 'textEmpty' as const}
};

export const slideAt = (index: number) => `translate(calc(${-index * 100}% * var(--reflect)), 0)`;
