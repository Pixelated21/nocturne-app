import { mutationOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const startDemoMutation = () =>
	mutationOptions({
		mutationFn: (body: { switch?: boolean }) => unwrap(getApi().api.demo.post(body)),
		// A full load: nothing cached for whoever was here before survives.
		onSuccess: () => window.location.assign("/discover"),
	});
