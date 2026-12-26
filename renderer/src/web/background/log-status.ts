export type LogStatus = 'waiting' | 'ok' | 'not-found' | 'error';

// The game's log can be read with the game closed: the footer then says it is waiting, like the badge on Start here.
export const shownLogStatus = (status: LogStatus, gameMissing: boolean | undefined): LogStatus => (status === 'ok' && gameMissing ? 'waiting' : status);
