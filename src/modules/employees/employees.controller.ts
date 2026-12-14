import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ADMIN_ROLES } from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { AttendanceNoteDTO } from './dto/attendance-note.dto';
import { CreateEmployeeActivityDTO } from './dto/create-employee-activity.dto';
import { EmployeeAttendanceQueryDTO } from './dto/employee-attendance-query.dto';
import { ManualAttendanceDTO } from './dto/manual-attendance.dto';
import { UpdateEmployeeProfileDTO } from './dto/update-employee-profile.dto';
import { EmployeesService } from './employees.service';

@Controller('employees')
@Roles(UserRole.WORKER, ...ADMIN_ROLES)
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get('me')
  getMyProfile(@CurrentUser() user: AuthUser) {
    return this.employees.getProfile(user.id);
  }

  @Post('me/check-in')
  @Roles(UserRole.WORKER)
  checkIn(@CurrentUser() user: AuthUser, @Body() input: AttendanceNoteDTO) {
    return this.employees.checkIn(user.id, input.note);
  }

  @Post('me/check-out')
  @Roles(UserRole.WORKER)
  checkOut(@CurrentUser() user: AuthUser, @Body() input: AttendanceNoteDTO) {
    return this.employees.checkOut(user.id, input.note);
  }

  @Get('me/attendance')
  @Roles(UserRole.WORKER)
  myAttendance(
    @CurrentUser() user: AuthUser,
    @Query() query: EmployeeAttendanceQueryDTO,
  ) {
    return this.employees.listAttendance(user.id, query);
  }

  @Get('me/activities')
  @Roles(UserRole.WORKER)
  myActivities(
    @CurrentUser() user: AuthUser,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.employees.listActivities(user.id, page, limit);
  }

  @Post('me/activities')
  @Roles(UserRole.WORKER)
  createActivity(
    @CurrentUser() user: AuthUser,
    @Body() input: CreateEmployeeActivityDTO,
  ) {
    return this.employees.createActivity(user.id, input);
  }

  @Get()
  @Roles(...ADMIN_ROLES)
  list(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
  ) {
    return this.employees.listEmployees(page, limit, search);
  }

  @Get(':employeeId/attendance')
  @Roles(...ADMIN_ROLES)
  attendance(
    @Param('employeeId') employeeId: string,
    @Query() query: EmployeeAttendanceQueryDTO,
  ) {
    return this.employees.listAttendance(employeeId, query);
  }

  @Put(':employeeId/attendance')
  @Roles(...ADMIN_ROLES)
  saveAttendance(
    @Param('employeeId') employeeId: string,
    @Body() input: ManualAttendanceDTO,
  ) {
    return this.employees.saveAttendance(employeeId, input);
  }

  @Get(':employeeId/activities')
  @Roles(...ADMIN_ROLES)
  activities(
    @Param('employeeId') employeeId: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.employees.listActivities(employeeId, page, limit);
  }

  @Patch(':employeeId')
  @Roles(...ADMIN_ROLES)
  updateProfile(
    @Param('employeeId') employeeId: string,
    @Body() input: UpdateEmployeeProfileDTO,
  ) {
    return this.employees.updateProfile(employeeId, input);
  }
}
