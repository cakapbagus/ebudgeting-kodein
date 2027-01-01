import { app } from '../src/server/app';

export default {
  fetch(request: Request) {
    return app.fetch(request);
  },
};
