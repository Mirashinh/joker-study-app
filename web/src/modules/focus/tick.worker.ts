// In a Worker, the timer is not slowed down when the tab goes to the background.
setInterval(() => postMessage(0), 250);
