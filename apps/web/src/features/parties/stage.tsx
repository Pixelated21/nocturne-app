import { Button } from "@nocturne/ui/components/button";
import { PartyStage } from "@nocturne/ui/components/party";
import { useEffect, useRef, useState } from "react";

import { createBlackDetector, type MediaState } from "./media";

/** The lightest pixel of the current frame, or null while there is none. */
function brightest(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (!context || !video.videoWidth) return null;
	context.drawImage(video, 0, 0, canvas.width, canvas.height);
	const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
	let max = 0;
	for (let i = 0; i < data.length; i += 4) max = Math.max(max, data[i] as number, data[i + 1] as number, data[i + 2] as number);
	return max;
}

/** The host's own picture, muted, watched for the black of protected video. */
function Preview({ stream, noAudio }: { stream: MediaStream; noAudio: boolean }) {
	const ref = useRef<HTMLVideoElement>(null);
	const [black, setBlack] = useState(false);
	useEffect(() => {
		const video = ref.current;
		if (!video) return;
		video.srcObject = stream;
		void video.play().catch(() => null);
		const detect = createBlackDetector();
		const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 36 });
		const timer = setInterval(() => setBlack(detect(brightest(video, canvas), performance.now())), 1000);
		return () => {
			clearInterval(timer);
			setBlack(false);
		};
	}, [stream]);
	return (
		<div className="space-y-2">
			<video
				ref={ref}
				muted
				autoPlay
				playsInline
				aria-label="What you are sharing"
				className="aspect-video w-full rounded-md border border-line bg-void"
			/>
			<p className="text-xs text-muted-foreground">You are sharing. Guests see this picture.</p>
			{noAudio ? <p className="text-xs text-muted-foreground">No audio is being shared.</p> : null}
			{black ? (
				<p role="status" className="text-sm font-semibold">
					The picture is black. Protected video, as from most streaming services, cannot be shared.
				</p>
			) : null}
		</div>
	);
}

/** A guest's view. No playback controls: only sound, which browsers may block, and full screen. */
function Screen({ stream }: { stream: MediaStream }) {
	const ref = useRef<HTMLVideoElement>(null);
	const [silenced, setSilenced] = useState(false);
	useEffect(() => {
		const video = ref.current;
		if (!video) return;
		let current = true;
		video.srcObject = stream;
		video.muted = false;
		setSilenced(false);
		video.play().catch(() => {
			if (!current) return;
			video.muted = true;
			setSilenced(true);
			void video.play().catch(() => null);
		});
		return () => {
			current = false;
		};
	}, [stream]);
	const fullScreen = () => {
		const video = ref.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
		// iPhones can only put the video element itself full screen, by their own name for it.
		if (video?.requestFullscreen) void video.requestFullscreen().catch(() => null);
		else video?.webkitEnterFullscreen?.();
	};
	return (
		<div className="space-y-2">
			<video
				ref={ref}
				autoPlay
				playsInline
				aria-label="Shared screen"
				className="aspect-video w-full rounded-md border border-line bg-void"
			/>
			<div className="flex flex-wrap gap-2">
				{silenced ? (
					<Button
						onClick={() => {
							if (!ref.current) return;
							ref.current.muted = false;
							void ref.current.play().then(
								() => setSilenced(false),
								() => null,
							);
						}}
					>
						Tap for sound
					</Button>
				) : null}
				<Button variant="secondary" onClick={fullScreen}>
					Full screen
				</Button>
			</div>
		</div>
	);
}

export function SharedStage({ media }: { media: MediaState }) {
	if (media.local) return <Preview stream={media.local} noAudio={media.noAudio} />;
	if (media.sharer && media.failed.includes(media.sharer)) return <PartyStage room="no_relay" />;
	if (media.remote) return <Screen stream={media.remote} />;
	if (media.sharing) return <PartyStage room="live" note="Connecting to the shared screen." />;
	return <PartyStage room="lobby" />;
}
