/**
 * The sample catalogue. Every title is invented; ids sit far outside TMDB's
 * numbering so a sample can never turn into another work (defect K2).
 */
import { type CatalogTitle, isAnime, type MediaType } from "./types";

type Row = [name: string, year: number, genres: number[], language: string, overview: string];

const films: Row[] = [
	["Red Meridian", 2026, [53], "en", "A surveyor finds a line on the map that moves every night."],
	["Salt Water", 2026, [18], "en", "Two brothers try to refloat their father's boat before the storms."],
	["The Ninth Floor", 2025, [27, 9648], "en", "The lift stops at a floor the building does not have."],
	["Night Freight", 2024, [53, 28], "en", "A driver learns her cargo has a passenger."],
	["Yard Lights", 2023, [18], "en", "A summer of football under one failing floodlight."],
	["Signal Hill", 2026, [878], "en", "A relay station starts answering messages nobody sent."],
	["Kite Weather", 2025, [10749], "en", "Two rival kite makers share one windy beach."],
	["The Long Receipt", 2024, [35], "en", "A shop clerk tries to return a thing sold in 1998."],
	["Copper Season", 2022, [18, 12], "en", "A family follows the last of the mine work north."],
	["Quiet Engine", 2021, [878, 53], "en", "A mechanic builds a motor that makes no sound at all."],
	["Sunday Crossing", 2025, [35, 18], "en", "Everyone on the last ferry has the same bad news."],
	["Glass Orchard", 2023, [9648], "en", "A greenhouse keeps fruit nobody planted."],
	["Harbour Rules", 2020, [53, 80], "en", "A dock clerk notices the same crate every Friday."],
	["Mango Republic", 2026, [35], "en", "A street vendor runs for mayor to save one tree."],
	["Northbound Static", 2019, [27], "en", "A car radio picks up tomorrow's traffic reports."],
	["Paper Lions", 2024, [28, 12], "en", "Three carnival builders chase a stolen costume."],
	["Small Hours Bakery", 2022, [10749, 35], "en", "The night shift falls for the morning shift."],
	["Blue Ledger", 2025, [18, 53], "en", "An accountant finds her own name in a dead man's books."],
	["The Tin Compass", 2023, [16, 12], "en", "A tin toy sets out to find the child who lost it."],
	["Button Moon", 2021, [16, 35], "en", "A tailor's mouse stitches a new moon."],
	["Otter Post", 2024, [16, 10751], "en", "The river mail must get through."],
	["Sky Lantern Line", 2024, [16, 12], "ja", "A girl rides the last lantern train to find her aunt."],
	["The Cicada Room", 2023, [16, 18], "ja", "A summer house remembers everyone who slept there."],
	["Tin Star Kitchen", 2025, [16, 35], "ja", "A retired robot cooks for a mountain village."],
	["Harbour of Foxes", 2022, [16, 9648], "ja", "Lights on the water lead a ferryman astray."],
	["Rain Cartographer", 2026, [16, 878], "ja", "A student maps a city that only appears when it rains."],
	["Lighthouse Frequency", 2021, [16, 18], "ja", "Two keepers who never met trade songs by radio."],
	["Comet Delivery", 2020, [16, 12], "ja", "A courier has one night to deliver a falling star."],
	["Slow Tide Letters", 2019, [16, 10749], "ja", "Bottled letters arrive thirty years late."],
	["Iron Blossom", 2025, [16, 28], "ja", "A gardener pilots the machine that planted the war."],
];

const series: Row[] = [
	["Glass Harbour", 2025, [18], "en", "Two sisters run a night ferry and the cargo nobody signs for."],
	["Dead Calm Diner", 2026, [9648, 80], "en", "Every regular has an alibi, and the same one."],
	["Low Tide Club", 2025, [35], "en", "Retired swimmers solve the town's smallest crimes."],
	["The Night Desk", 2024, [18, 80], "en", "A hotel porter writes down what guests leave behind."],
	["Parish Line", 2023, [18], "en", "One bus route, eight stops, eight families."],
	["Static Gardens", 2022, [10765, 9648], "en", "A housing estate where the radios grow back."],
	["Lucky Seven Crew", 2024, [10759, 35], "en", "A road repair gang keeps finding old money."],
	["Counter Offer", 2025, [35], "en", "A pawn shop's staff haggle over everything."],
	["The Salt Court", 2021, [18, 10765], "en", "A coastal kingdom argues over who owns the sea."],
	["Second Bell", 2020, [18, 10751], "en", "A school caretaker knows every secret."],
	["Cable & Sons", 2023, [35, 10751], "en", "Three generations rewire one stubborn town."],
	["Green Flash", 2026, [10759], "en", "A sailing team races a light on the horizon."],
	["Ledger of Smoke", 2022, [80, 18], "en", "A fire inspector follows the insurance money."],
	["Orchard Watch", 2024, [9648], "en", "Someone is counting the trees at night."],
	["Wind-up City", 2023, [16, 35], "en", "Clockwork neighbours get on each other's springs."],
	["Puddle Patrol", 2025, [16, 10751], "en", "Four frogs keep the peace after rain."],
	["The Mapmaker's Dog", 2021, [16, 10759], "en", "A dog finishes the map its owner began."],
	["Paper Moon Radio", 2024, [16, 18], "ja", "A late-night host takes calls from the far side of town."],
	["Orbit Nine", 2023, [16, 10765], "ja", "A salvage crew circles a station that will not die."],
	["Kite Season", 2026, [16, 10759], "ja", "Sky racers fight for the last open cliff."],
	["Noodle Stand Exorcists", 2025, [16, 35], "ja", "Broth keeps the spirits calm. Mostly."],
	["Seventh Platform", 2022, [16, 9648], "ja", "The train that stops there is always empty."],
	["Clockwork Tea House", 2021, [16, 18], "ja", "A brewer mends people's days for the price of a cup."],
	["Ashfall Academy", 2024, [16, 10759], "ja", "Cadets learn to fly under a smoking mountain."],
	["Moth Lantern Diaries", 2020, [16, 10765], "ja", "A librarian catalogues the dreams of insects."],
	["Harbour Girls Rowing", 2023, [16, 35], "ja", "Five novices, one leaking boat."],
	["Winter Relay", 2019, [16, 18], "ja", "A mountain team runs the post through the snow."],
	["Echo Orchard", 2026, [16, 9648], "ja", "Fruit that repeats the last thing it heard."],
	["Starfish Detective", 2022, [16, 80], "ja", "Five arms, one suspect."],
	["The Violet Hour", 2025, [16, 10749], "ja", "Two classmates meet only at dusk."],
];

const build = (rows: Row[], mediaType: MediaType, base: number): CatalogTitle[] =>
	rows.map(([name, year, genres, originalLanguage, overview], index) => {
		const id = base + index + 1;
		return {
			source: "fixture",
			mediaType,
			id,
			name,
			originalName: name,
			overview,
			poster: `/art/fixtures/${id}.svg`,
			// Every fourth sample has no wide art, so the poster stage stays in use.
			backdrop: id % 4 === 3 ? null : `/art/fixtures/${id}-wide.svg`,
			releaseDate: `${year}-03-01`,
			genres,
			originalLanguage,
			isAnime: isAnime(genres, originalLanguage),
		};
	});

export const fixtureTitles: CatalogTitle[] = [
	...build(films, "movie", 900_000_100),
	...build(series, "tv", 900_000_200),
];
