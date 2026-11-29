import type { CSSProperties, ReactNode } from 'react';

/**
 * A word split into letters that the scroll loop bends with scroll velocity.
 * Screen readers get the whole word once; the letters are presentation.
 */
export const KineticWord = ({ text }: { text: string }): ReactNode => (
  <span data-kinetic="" className="kinetic">
    <span className="sr-only">{text}</span>
    <span aria-hidden="true" className="kinetic-letters">
      {Array.from(text).map((letter, index) => (
        // Position is the identity here: the word is fixed text and letters repeat ("London").
        // The outer span rises with the pane; the inner one is bent by the scroll loop.
        <span
          key={`${letter}-${index}`}
          className="kinetic-letter"
          style={{ '--i': index } as CSSProperties}
        >
          <span data-letter="" className="kinetic-glyph">
            {letter}
          </span>
        </span>
      ))}
    </span>
  </span>
);
