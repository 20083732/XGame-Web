from __future__ import unicode_literals
from io import BytesIO, open
import os
import disc
import backend
from lab import Lab, cabinet, expect_archive, iso, metadata


class DiscTests(Lab):
    def test_mounted_iso_reads_members_in_place(self):
        data = cabinet()
        path = self.put('disc.Iso', iso(data))
        with expect_archive(data):
            source = backend.disc_source(self.root, container=True)
            self.assertEqual(source, path)
            cab = disc.Cabinet(source)
            self.assertEqual(cab.read('lab.evx'), b'lab-payload')
            self.assertEqual(cab.read('0003.bmp'), b'Z')
            self.assertEqual(cab.save_names['slots'][9], 'Lab_9.sav')
            self.assertEqual(os.listdir(self.root), ['disc.Iso'])
            self.put('disc.Iso', iso(data[:-1]+b'!'))
            self.assertRaises(ValueError, disc.Cabinet, source)

    def test_disc_selection_and_local_import(self):
        self.assertRaises(ValueError, backend.disc_source, self.root, True)
        self.put('one.iso', iso(b'test'))
        with expect_archive(b'test'):
            self.assertEqual(backend.disc_source(self.root), os.path.join(self.root, 'DATA1.CAB'))
        os.unlink(os.path.join(self.root, 'DATA1.CAB'))
        self.put('two.ISO', iso(b'test'))
        self.assertRaises(ValueError, backend.disc_source, self.root, True)
        cab = self.put('data1.cab', b'test')
        self.assertEqual(backend.disc_source(self.root, container=True), cab)

    def test_import_disc_from_iso_and_mounted_folder(self):
        data = b'test-only container'
        src = self.put('lab.iso', iso(data))
        target = os.path.join(self.root, 'copy')
        with expect_archive(data):
            self.assertEqual(disc.iso_extent(BytesIO(iso(data))), (20*2048, len(data)))
            self.assertEqual(disc.import_disc(src, target), target)
            with open(target, 'rb') as f:
                self.assertEqual(f.read(), data)
            self.put('DaTa1.Cab', data)
            self.put('copy', b'keep existing bytes')
            disc.import_disc(self.root, target)
            with open(target, 'rb') as f:
                self.assertEqual(f.read(), b'keep existing bytes')

    def test_corruption_leaves_no_output(self):
        bad = self.put('bad.cab', b'bad!')
        target = os.path.join(self.root, 'copy')
        self.assertRaises(ValueError, disc.iso_extent, BytesIO(b''))
        with expect_archive(b'good'):
            self.assertRaises(ValueError, disc.import_disc, bad, target)
            self.assertRaises(ValueError, disc.transfer, BytesIO(b'g'), 0, 4)
            self.assertRaises(ValueError, disc.transfer, BytesIO(b'good'), 0, 3)
        self.assertFalse(os.path.exists(target))

    def test_directory_and_block_reader_without_extraction(self):
        data = cabinet()
        path = self.put('lab.cab', data)
        self.assertRaises(ValueError, disc.Cabinet, path)
        with expect_archive(data):
            cab = disc.Cabinet(path)
            self.assertEqual(len(cab.items), 1929)
            self.assertEqual(cab.read('LAB.EVX'), b'lab-payload')
            self.assertEqual(cab.read('0003.bmp'), b'Z')
            self.assertEqual(cab.save_names['system'], 'Lab_sys.sav')
            self.assertRaises(KeyError, cab.read, 'xgame.exe')
            self.assertRaises(KeyError, cab.read, '0002.txt')
            self.assertRaises(ValueError, cab._member, (len(data)-1, 4, 4, 0))
        self.assertEqual(os.listdir(self.root), ['lab.cab'])
        self.assertRaises(ValueError, disc.Cabinet, path)

    def test_filename_operands_and_inconsistent_inputs(self):
        data = metadata(b'Bench7')
        names = disc.native_save_names(data)
        self.assertEqual(names['slots'], ['Bench7%d.sav' % i for i in range(10)])
        self.assertEqual(names['system'], 'Bench7sys.sav')
        for pos in (0x41fa, 0x4522, 0x11be2, 0x12379, 96):
            self.assertRaises(ValueError, disc.native_save_names, data[:pos]+b'\0'+data[pos+1:])
        self.assertRaises(ValueError, disc.native_save_names, metadata(b'../lab'))

    def test_logical_names(self):
        self.assertEqual(disc.logical('00000\\Lab.EV_'), 'lab.evx')
        self.assertEqual(disc.logical('00001\\T\\N1.oz_'), 't/a6.bmp')
        self.assertEqual(disc.logical('A\\B.WAV'), 'a/b.wav')
