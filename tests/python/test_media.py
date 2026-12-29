# coding: utf-8
from __future__ import unicode_literals
import os
import struct
import disc
from lab import Lab


class MediaTests(Lab):
    def test_filename_detection_and_format_priority(self):
        for name in ['Track 07.mp3', 'disc2-07.wav', 'Track07.M4A', '07.ogg',
                     'CD2 08.flac', 'unknown.opus', '01.mp3', '.07.aac', 'ignore.txt']:
            self.put(name, b'.')
        t, unknown = disc.scan(self.root)
        self.assertEqual(sorted(t), [7, 8])
        self.assertEqual([f.ext for f in t[7]], ['wav','m4a','mp3','ogg'])
        self.assertEqual(unknown, ['unknown.opus'])
        self.assertEqual(disc.track_number('音轨 08'), 8)
        self.assertEqual(disc.track_number('トラック 14'), 14)

    def test_embedded_tags_and_manual_override(self):
        self.put('a.ogg', b'TRACKNUMBER=11/32')
        self.put('b.wav', b'ITRK\x03\0\0\0' + b'12\0')
        self.put('c.mp3', b'ID3\x03'+b'\0'*6+b'TRCK'+b'\0'*7+b'13/32')
        self.put('d.m4a', b'_'*262144+b'trkn'+b'\0'*4+b'data'+b'\0'*11+b'\x0e')
        self.put('07.wav', b'')
        self.put('tracks.json', b'{"15":"07.wav"}')
        groups, unknown = disc.scan(self.root)
        self.assertEqual(unknown, [])
        self.assertEqual(sorted(groups), [11,12,13,14,15])
        self.assertEqual([groups[i][0].ext for i in sorted(groups)],
                         ['ogg','wav','mp3','m4a','wav'])

    def test_renumbering_only_for_a_complete_set(self):
        for i in range(1,32):
            self.put('%02d.wav' % i, b'')
        self.assertNotIn(32, disc.scan(self.root)[0])
        self.put('32.wav', b'')
        tracks = disc.scan(self.root)[0]
        self.assertEqual(sorted(tracks), list(range(2,34)))
        self.assertTrue(tracks[2][0].path.endswith('01.wav'))
        self.put('tracks.json', b'{"2":"02.wav"}')
        self.assertTrue(disc.scan(self.root)[0][2][0].path.endswith('02.wav'))

    def test_mixed_disc_skips_data_and_streams_only_requested_frames(self):
        self.put('Sectors.bin', b'D'*2352 + b'A'*2352 + b'B'*2352)
        cue = (b'FILE "sectors.bin" BINARY\nTRACK 01 MODE1/2352\nINDEX 01 00:00:00\n'
               b'TRACK 02 AUDIO\nINDEX 01 00:00:01\nTRACK 03 AUDIO\nINDEX 01 00:00:02\n')
        path = self.put('lab.cue', cue)
        self.put('Track02.mp3', b'abc')
        groups = disc.scan(self.root)[0]
        self.assertEqual(sorted(groups), [2,3])
        self.assertEqual([s.ext for s in groups[2]], ['mp3','bin'])
        track = groups[2][1]
        full = b''.join(track.blocks(0, track.size))
        self.assertEqual(full[:4], b'RIFF')
        self.assertEqual(struct.unpack_from(b'<I', full, 40)[0], 2352)
        self.assertEqual(full[44:], b'A'*2352)
        self.assertEqual(b''.join(track.blocks(37, 52)), full[37:52])
        self.assertEqual(b''.join(groups[3][0].blocks(44, 52)), b'B'*8)
        self.put('lab.cue', cue.replace(b'00:00:02', b'00:01:00'))
        self.assertRaises(ValueError, disc.cue_tracks, path)
