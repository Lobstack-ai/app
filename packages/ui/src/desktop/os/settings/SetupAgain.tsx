import { setupAgain } from '../../setupAgain.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';

/** Setup, reached from Help. */
export function SetupAgain(): JSX.Element {
  return (
    <>
      <p className={p('muted')} style={{ margin: '0 0 16px' }}>
        Go through first setup again. Nothing you’ve set up is lost
      </p>
      <Btn kind="white" onClick={() => setupAgain(true)}>
        Run Setup Again
      </Btn>
    </>
  );
}
