// The tests of the kit's own parts run with the larger fixture course, which registers every plug-in.
import { full } from "../fixture/full";
import { installCourse } from "../src/course/current";

installCourse(full);
