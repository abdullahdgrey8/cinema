import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import {cinema,HASH,torrent,until} from './helpers.mjs';

test('embedded languages, audio switching and subtitle extraction use exact stream indices',async t=>{
  const c=await cinema(t),name='languages.mkv';
  const subtitle=path.join(c.dir,'captions.srt');
  await fs.writeFile(subtitle,'1\n00:00:01,000 --> 00:00:03,000\nEmbedded caption\n');
  const child=spawn(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=12',
    '-f','lavfi','-i','sine=frequency=440:duration=12','-f','lavfi','-i','sine=frequency=880:duration=12',
    '-i',subtitle,'-map','0:v','-map','1:a','-map','2:a','-map','3:s',
    '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=jpn',
    '-metadata:s:s:0','language=eng','-c:v','libx264','-preset','ultrafast','-g','48',
    '-c:a','aac','-c:s','srt',path.join(c.dir,name)],{windowsHide:true,stdio:'ignore'});
  assert.equal((await once(child,'close'))[0],0);
  const size=(await fs.stat(path.join(c.dir,name))).size;
  c.state.torrents=[torrent(c.dir,{name,size,total_size:size,progress:1})];
  c.state.files.set(HASH,[{index:0,name,size,progress:1,priority:1,piece_range:[0,0]}]);
  await c.api('/api/prepare',{hash:HASH,index:0});
  const initial=await until(async()=>{
    const p=await c.api('/api/playback?hash='+HASH+'&index=0');
    return p.status==='ready'&&p;
  },{timeout:18000});
  assert.deepEqual(initial.embeddedTracks.filter(t=>t.type==='audio').map(t=>t.language),['eng','jpn']);
  const sub=initial.embeddedTracks.find(t=>t.type==='subtitle');
  const imported=await c.api('/api/subtitles/embedded',{hash:HASH,index:0,streamIndex:sub.index});
  assert.match(await (await c.request(imported.url)).text(),/Embedded caption/);
  const japanese=initial.embeddedTracks.find(t=>t.language==='jpn');
  await c.api('/api/prepare',{hash:HASH,index:0,audioIndex:japanese.index});
  const switched=await until(async()=>{
    const p=await c.api('/api/playback?hash='+HASH+'&index=0');
    return p.status==='ready'&&p;
  },{timeout:18000});
  assert.equal(switched.selectedAudio,japanese.index);
  assert.equal(switched.mode,'hls');
  assert.notEqual(initial.url,switched.url);
  const invalid=await c.request('/api/prepare',{hash:HASH,index:0,audioIndex:sub.index});
  assert.equal(invalid.status,409);
});
