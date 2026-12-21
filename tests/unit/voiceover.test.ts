import { expect, it } from 'vitest';
import { microphoneError } from '../../src/lib/voiceover';

it('explains denied, missing and occupied microphone permissions', () => {
  expect(microphoneError(new DOMException('denied', 'NotAllowedError'))).toMatch(/permission was denied/);
  expect(microphoneError(new DOMException('missing', 'NotFoundError'))).toMatch(/No microphone/);
  expect(microphoneError(new DOMException('busy', 'NotReadableError'))).toMatch(/busy/);
  expect(microphoneError(new Error('custom'))).toBe('custom');
});
