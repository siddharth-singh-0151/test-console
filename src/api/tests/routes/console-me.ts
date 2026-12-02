import { json } from "../../../lib/http";
import { route } from "../route";

export default route({
  method: "GET", path: "/console/me", auth: "console",
  async handler({ auth: user }) {
    return json({ email: user.email });
  },
});
