import { Innertube } from 'youtubei.js';
import fs from 'fs'

const youtube = await Innertube.create();

const result = await youtube.search('Skyfall musica');

// fs.writeFileSync('debug.json', JSON.stringify(result.videos[1], null, 2))


const videoId = result.videos[1]["video_id"]

