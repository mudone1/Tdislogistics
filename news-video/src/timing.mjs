// The same lengths as page/reel.js (a test compares them).
export const FPS = 30, INTRO = 3, STORY = 4, END = 4;
export const length = (script) => INTRO + script.stories.length * STORY + (script.grave ? 0 : END);
